# F6 — Background Job Queue

## What it is
A job layer that moves the slow generation work (text post, carousel, image variants) **off the HTTP request**. Instead of the request waiting 10–40s for generation to finish, the API now:

1. **Enqueues** a job and immediately returns `202 Accepted` + `{ jobId }`.
2. The job runs in the background (worker).
3. The client **polls** `GET /api/agent/jobs/:id` until the job is `completed` (gets the result) or `failed` (gets the error). Progress (%) + a stage label stream back while it runs.

It ships with **two interchangeable backends**, chosen automatically:

| Backend | When | Properties |
|---|---|---|
| **In-process** | `REDIS_URL` not set (default) | Zero setup. Jobs run on `setImmediate`, status kept in a Map (1h TTL). Same enqueue→poll contract. **Lost on restart.** |
| **BullMQ + Redis** | `REDIS_URL` set | Durable across restarts, automatic retries, multiple/horizontal workers, concurrency control. |

> `bullmq` + `ioredis` are **already installed** (`linkb/package.json`). The ONLY switch is `REDIS_URL` in `.env`: commented out → in-process; uncommented with a real URL → BullMQ. No code changes either way.

### Turning on the durable (Redis) backend
1. Get a Redis URL (see options below).
2. In `linkb/.env`, uncomment and set `REDIS_URL=...` (it's pre-written, commented, near the bottom).
3. Restart the backend. You'll see `[Jobs] BullMQ + Redis backend active` + `[Jobs] Redis connected.`

**Where to get a free Redis URL:**
- **Upstash** — https://console.upstash.com → create database → copy the `rediss://` URL. (Free tier, TLS, easiest.)
- **Redis Cloud** — https://redis.io/try-free → free 30MB DB → copy connection URL.
- **Local/dev** — `docker run -p 6379:6379 redis` → `REDIS_URL=redis://localhost:6379`.

`JOB_CONCURRENCY` (default 3) controls how many jobs a worker runs at once.

## What it does (concretely)
- `POST /api/agent/generate` → `202 { jobId }` (was: `200` + full post after 10–40s).
- `POST /api/agent/carousel/generate` → `202 { jobId }`.
- `POST /api/agent/:postId/image-variants` → `202 { jobId }`.
- `GET /api/agent/jobs/:id` → `{ status, progress, progressLabel, result, error }`.
  - `status`: `queued | active | completed | failed`.
  - `result`: the generated post object (for generate/carousel) or `{ variants }` (for image variants), only when `completed`.
  - Ownership-guarded: a user can only read their own job (`owner` is checked).

The frontend `api.ts` wrappers (`generateDraft`, `generateCarousel`, `generateImageVariants`) now **enqueue then poll internally** and resolve to the same value as before — so callers are unchanged, but they also accept an optional `onProgress` callback that surfaces live progress.

## Why we need it
Generation is the slowest thing in the app. Run inline it caused:
- **Client/proxy timeouts** — a 30–40s request often exceeds gateway/load-balancer limits (commonly 30s) → the user sees a failure even though generation succeeded server-side.
- **Lost work on deploy/restart** — killing the process mid-request threw the work away with no record.
- **No retries, no status, no progress** — a transient LLM/network blip failed the whole thing; the user stared at a spinner with no feedback.
- **Head-of-line blocking risk** — long requests tie up server resources and make scaling awkward.

## Before vs After

**Before (synchronous):**
```
Client → POST /agent/generate ───────────(holds 10–40s)───────────→ 200 + post
                      │
                      └─ if it exceeds the gateway timeout → 504, user sees error
                         if the server restarts → work lost, nothing recorded
```

**After (queued):**
```
Client → POST /agent/generate → 202 { jobId }        (returns in ~ms)
            ↓
        worker runs pipeline (research→write→image), reports progress
            ↑
Client → GET /agent/jobs/:id (poll ~1.2s) → {status, progress%, label}
            └─ completed → { result: post }   │  failed → { error }
```
- No held connection → no gateway timeout.
- Progress bar with stage labels ("Researching", "Writing", "Generating cover image", "Rendering cover 2 of 3").
- With Redis: survives restarts + auto-retry + scale workers horizontally.

## What it affects (files)
**Backend**
- `src/services/jobQueue.service.js` — **NEW.** The queue: `enqueue`, `getJob`, `registerHandler`; in-process + BullMQ backends; owner tracking; TTL pruning.
- `src/services/jobHandlers.js` — **NEW.** Registers `generateDraft` / `generateCarousel` / `imageVariants` handlers (kept separate to avoid a circular require with `agent.service`).
- `src/services/agent.service.js` — `generateDraft`, `generateCarousel`, `generateImageVariants` accept an optional `onProgress(pct, label)` and emit stage progress. **Backward compatible** (defaults to a no-op) — the scheduler/autopilot/cron callers are unaffected.
- `src/controllers/agent.controller.js` — `generate`, `generateCarousel`, `imageVariants` now **enqueue** and return `202 + jobId`; new `getJobStatus` controller.
- `src/routes/agent.routes.js` — new `GET /jobs/:id`.
- `src/server.js` — requires `jobHandlers` at startup so handlers are registered before any enqueue.

**Frontend**
- `src/lib/api.ts` — `awaitJob` (poll helper) + `enqueueJob`; `generateDraft` / `generateCarousel` / `generateImageVariants` rewritten to enqueue→poll, each taking an optional `onProgress`. Same return types as before.
- `src/app/generate/page.tsx`, `src/components/generate/GenerateForm.tsx` — show live progress label/% in the Generate button.
- `src/app/carousel/page.tsx` — progress label/% in the Generate/Regenerate flow.
- `src/components/generate/PostReviewEditor.tsx` — progress % on the image-variants run.

**Not affected (deliberately):** the scheduler, autopilot, and cron call `AgentService` directly (no HTTP request to hold), so they stay synchronous in their own background loop.

## Config / env (all optional)
| Var | Effect |
|---|---|
| `REDIS_URL` | If set → durable BullMQ backend (deps already installed). Otherwise in-process. |
| `JOB_CONCURRENCY` | BullMQ worker concurrency (default 3). |

## Graceful degradation & edge cases
- **No Redis / no bullmq** → in-process backend (the default path). Everything works.
- **Server restart with in-process backend** → in-flight jobs are lost; a poll for that id returns `404` → the client surfaces "Generation failed, try again". (Redis backend survives this.)
- **Job result TTL** → finished jobs are readable for 1h (in-process) / 1h (BullMQ `removeOnComplete`).
- **Poll timeout** → the client gives up after 6 minutes with a clear error.
- **Ownership** → `GET /jobs/:id` only returns a job to its owner.

## Status: ✅ Implemented.
