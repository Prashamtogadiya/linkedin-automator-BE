# LinkedIn Automator — Scaling & Optimization Plan

> Every optimization to make the backend handle **concurrency**, **latency**, and **load** well. For each: **why** we need it, **what it is today (current)**, **what it becomes (after)**, **how** to do it (files + mechanism), plus **effort / risk / payoff**.

Context: the heavy work is **generation** (LLM calls 10–40s) and **rendering** (resvg/sharp/pdfkit, CPU-bound). Everything runs in **one Node process**, **inside the HTTP request**. Two already-shipped wins (per `docs/SCALING_RENDER_PIPELINE.md`): mesh-blur → radial gradients (~13× faster), and the **Piscina worker pool** (`renderPool.service.js`) that moves rasterization/PDF off the main thread.

Recently shipped: **Drive OAuth client caching + retry** and **LLM transient-network retry** (see `O3`), the **background job queue** (in-process → BullMQ/Redis; feature F6), the **image-proxy cache** (in-memory LRU + immutable headers; part of `O8`), and **deterministic font rendering + glyph-safety** (see `O12`). Files: `googleDrive.service.js`, `config/anthropic.js`, `config/llm.js`, `jobQueue.service.js`, `agent.controller.js`, `constants/fonts.js`, `infographic.service.js`, `carouselSlide.service.js`.

---

## O1. Render concurrency cap (semaphore)  ▶ do first

**Why:** The Piscina pool has a fixed thread count (`cores − 1`). If many users hit "generate" at once, Piscina queues *all* tasks, but each still wants a core. More in-flight work than cores → OS time-slices → **everything gets slower**, and each queued task holds its SVG/PNG buffers in RAM (a 2160px PNG ≈ 1–1.5 MB; an 8-slide deck ≈ 10 MB). A burst can pin CPU at 100% and OOM the process.

**Current:** No cap. `generateCarousel`/`generatePostImage` call `renderPool.rasterize` with unbounded concurrency. The only guard is the scheduler's own `running` flag.

**After:** At most **N** heavy generations run at once (N ≈ `cores − 1`); the rest wait in a short, bounded line. Latency becomes predictable, memory bounded, box never thrashes. If the queue is too deep, return `429 Too Many Requests` instead of queuing forever.

**How:**
- New `src/services/renderLimit.service.js` exporting a `p-limit` instance sized to `max(2, cores-1)`.
- Wrap the heavy sections in `agent.service.js`: the per-slide loop in `generateCarousel` (~L1173) and the `rasterize` in `generatePostImage` (~L728), or wrap the whole generation entry.
- Add a `limit.pendingCount > threshold → 429` guard in the controllers.
- Optional per-user sub-limit (1 in-flight generation/user) for fairness.

**Effort:** ~30 min. **Risk:** very low (pure gate, output unchanged). **Payoff:** predictable latency + memory safety + abuse valve.

---

## O2. Background job queue (BullMQ + Redis) + worker process  ✅ DONE (in-process default; Redis optional)

**Shipped:** Implemented as feature **F6** with a **dual backend** so it needs no infra to use — an **in-process** queue (default, zero setup) that auto-upgrades to **BullMQ + Redis** when `REDIS_URL` + `bullmq`/`ioredis` are present (`jobQueue.service.js`). Generation controllers return `202 + { jobId }`; clients poll `GET /agent/jobs/:id`. Frontend `api.ts` enqueues→polls transparently with a progress bar. The notes below remain the reference for the **separate-worker-process / horizontal-scale** step (still pending: today the worker runs inside the web process; split it out + Redis when scaling beyond one instance — pairs with O5).

**Why:** Even with O1, generation runs **inside the request** in the **web process**. That means: long-held HTTP connections (client/proxy timeouts, retries that double-spend LLM credit); work lost on deploy/crash; no cross-machine scaling; no built-in retries/backpressure/visibility.

**Current:** `POST /carousel/generate` → `await AgentService.generateCarousel(...)` → response after 10–40s. One process does API + render + scheduler.

**After:** API **enqueues a job** and returns `202 + jobId` immediately. Separate **worker process(es)** consume jobs, run the same `AgentService` code, write the draft. Frontend polls `GET /jobs/:id` (`queued → active → completed(draftId) / failed(reason)`). Free retries with backoff, priorities, per-worker concurrency, and an admin dashboard. Scale render capacity by adding worker processes/containers without touching the web tier.

**How:** (full sketch in `docs/SCALING_RENDER_PIPELINE.md` §4)
- `src/queue.js` — shared `Queue('generate', { connection })`.
- Controllers → `genQueue.add('carousel'|'post', data, { attempts: 3, backoff: exponential })`.
- `src/worker.js` (separate `node src/worker.js`) — `new Worker('generate', handler, { concurrency: 2 })`; handler calls `generateCarousel`/`generateDraft`. Worker still uses the Piscina pool internally (job-level vs thread-level — they stack).
- Status endpoint reads `job.getState()` / `job.returnvalue` / `job.failedReason`.
- Frontend: `lib/api.ts` switches generate calls from await-response to enqueue+poll.

**Effort:** ~1 day. **Risk:** medium (new infra + API-shape change; output bytes identical). **Payoff:** decoupled, retry-safe, deploy-safe, horizontally scalable. **Needs:** Redis.

**Adopt when:** concurrent generations are regularly non-trivial, or you scale to >1 instance.

---

## O3. Resilient external calls (retries + connection reuse)  ✅ partly done

**Why:** Every generation hits 3–4 external services (Tavily, Anthropic/Groq, HuggingFace/Pollinations, Google Drive). Under concurrency these drop sockets (`ECONNRESET`, `socket hang up`, timeouts). Without retries, one transient blip fails the whole generation. The reported carousel failures came from exactly this.

**Current → After:**
- **Google Drive** — *was* a fresh `OAuth2` client per call (token refresh storm on `oauth2.googleapis.com/token` under concurrency). **Now** a single cached client + `withRetry` (exp backoff) on create/permissions/download/delete. ✅ `googleDrive.service.js`.
- **Anthropic** — *was* retry on rate-limit only. **Now** also retries transient network errors. ✅ `config/anthropic.js`.
- **Groq** — *was* network throw escaped the retry loop. **Now** wrapped: transient errors retry like a 503. ✅ `config/llm.js`.

**Still to do:**
- **Tavily** (`tavilySearch`, `agent.service.js` L264) — has a 30s timeout but **no retry**; currently caught-and-skipped in carousel (research lost silently). Add 1 retry on timeout/`ECONNRESET`.
- **HuggingFace** (`huggingface.service.js`) — retries 503 once, falls back to Pollinations; fine, but add a network-error retry before fallback.
- **LinkedIn publish** (`linkedin.service.js`) — no retry on the publish POST or the binary PUT; a transient failure marks the post `FAILED`. Add bounded retry on idempotent-ish steps (init upload, PUT), careful **not** to double-create the post (the final `rest/posts` POST is not idempotent — retry only on connection errors *before* a response).
- Set explicit `timeout` on the LinkedIn axios calls (currently none → can hang a scheduler tick).

**Effort:** ~2–3 h for the remainder. **Risk:** low. **Payoff:** far fewer spurious generation failures under load.

---

## O4. Database indexes & query hygiene

**Why:** As `Post` volume grows, unindexed queries do collection scans → latency climbs and the scheduler's per-minute query gets slower.

**Current indexes:** `Post.linkedinUserId` (single), `Post.source` (single). `User.email`, `User.linkedinUserId`. `Autopilot.linkedinUserId` (unique). `CreditUsage.key` (unique). `Token.linkedinUserId` (implied by lookups).

**Hot queries missing good compound indexes:**
- Scheduler: `Post.find({ status:'SCHEDULED', scheduledAt: { $lte: now } })` → needs **compound `{ status: 1, scheduledAt: 1 }`**. This runs **every minute** — highest-value index in the app.
- History: `Post.find({ linkedinUserId, status? }).sort(createdAt desc)` → **`{ linkedinUserId: 1, createdAt: -1 }`** (and `{ linkedinUserId:1, status:1, createdAt:-1 }`).
- Queue: `{ status:'SCHEDULED' }` sorted by `scheduledAt` → covered by the scheduler compound index.
- Autopilot pending: `{ linkedinUserId, source:'autopilot', status:'DRAFT' }` → **`{ linkedinUserId:1, source:1, status:1, createdAt:-1 }`**.
- `Token.findOne({ linkedinUserId })` — ensure an index on `Token.linkedinUserId` (publish path calls it 2–3× per publish; see also O6).

**After:** Every hot path is an index seek, not a scan. Scheduler tick stays sub-ms even at 100k+ posts.

**How:** Add `PostSchema.index({ status:1, scheduledAt:1 })` etc. in the model files. Use `.lean()` on read-only list endpoints (history/queue already partly do) to skip Mongoose hydration. Add `.select()` to fetch only needed fields for list views.

**Effort:** ~1 h. **Risk:** very low. **Payoff:** scheduler + list latency stays flat as data grows.

---

## O5. Move the scheduler out of the web process (or guard multi-instance)

**Why:** The scheduler runs via `setInterval` **inside every web process** (`server.js` → `startScheduler`). If you ever run >1 web instance (needed to scale API throughput), **every instance** runs the scheduler → the same due post gets published N times, and autopilot fires N times.

**Current:** Single process, so it's fine today. But it's a latent correctness bug the moment you scale horizontally. Also, a heavy render on the web process can delay a scheduler tick (mitigated by the catch-up window + `running` guard, but still coupled).

**After:** Exactly one scheduler regardless of instance count; publishing isolated from API CPU.

**How (pick one):**
- **Simplest:** make the scheduler a **dedicated process** (like the O2 worker) — `node src/scheduler.js`; web processes don't start it.
- **If staying in-process:** add a **distributed lock** (Mongo `findOneAndUpdate` on a lease doc, or Redis `SET NX PX`) so only the lock-holder publishes a given tick. Also make publish **claim** each post atomically (`findOneAndUpdate({_id, status:'SCHEDULED'}, {$set:{status:'PUBLISHING'}})`) so two ticks can't grab the same post.

**Effort:** ~half a day. **Risk:** low–medium. **Payoff:** safe horizontal scaling; no duplicate posts.

---

## O6. Reduce redundant work per request (LLM + DB)

**Why:** Several hot paths do duplicate work that adds latency and cost.

**Current → After:**
- **Repeated `Token.findOne`** — `publishPost` calls `refreshAccessToken` (which does `Token.findOne`) **then** `Token.findOne` again, and `uploadImageToLinkedIn` does another. → Fetch the token doc once and pass it down. (3 queries → 1 per publish.)
- **Repeated `post.save()`** — `generateDraft` saves the post **5+ times** (create, after research, after content, after image, after cost). Each is a round-trip. → Batch into fewer saves (e.g. one mid-point checkpoint + one final), keeping a checkpoint only where partial-progress recovery matters.
- **Prompt caching (Anthropic)** — the writer/critic/humanizer system prompts are large and static. Anthropic prompt caching (`cache_control`) cuts repeat input cost to 0.1× and speeds TTFT. The pricing math is **already implemented** in `config/pricing.js` (cache read/write rates) but caching isn't enabled. → Add `cache_control` breakpoints on the static system prompts. Big credit savings under volume.
- **Carousel hashtag call** — `generateCarousel` makes a *second* LLM round-trip for hashtags. → Fold hashtags into the main carousel JSON response (one call) to cut a full round-trip.

**Effort:** ~half a day total. **Risk:** low (save-batching needs care for partial-failure recovery). **Payoff:** lower latency + materially lower Anthropic spend.

---

## O7. HTTP/connection-level efficiency

**Why:** Default axios uses a new connection per request and no global timeout in places; under load this wastes time on TLS handshakes and risks hung sockets.

**Current:** Per-call axios with mixed timeouts (Tavily 30s, HF 120s, Groq 120s; **LinkedIn calls have no timeout**). No keep-alive agent configured.

**After:** Reused TCP connections (keep-alive) to the handful of external hosts; every outbound call has a sane timeout; no socket leaks.

**How:**
- Configure a shared `http(s).Agent({ keepAlive: true, maxSockets })` on a central axios instance and use it for the high-frequency hosts (Anthropic via SDK already pools; Tavily/Groq/Drive benefit).
- Add explicit `timeout` to all LinkedIn axios calls.
- Consider an axios instance per external service with that service's retry/timeout policy baked in.

**Effort:** ~2 h. **Risk:** low. **Payoff:** lower per-call latency, no hung scheduler ticks.

---

## O8. Caching layer (trending, credit, hot reads)  ✅ image proxy done

**Why:** Some reads recompute or re-query needlessly.

**Current:** Trending topics cached in Mongo for 24h (good). **Image proxy (`GET /api/agent/image/:fileId`) now caches** — an in-memory LRU (`imageCache` Map, max 200 entries) holds `{ buffer, mimeType }` keyed by `fileId`, and responses set `Cache-Control: public, max-age=31536000, immutable`. So repeat loads of the same Drive image hit neither Drive nor the network. Credit status (`GET /api/credit`) still reads the singleton doc every call.

**After (remaining):** add an `ETag` (and optionally a CDN) in front of the image proxy; a tiny TTL cache on credit if the badge polls hot; when Redis exists (O2), move these caches there for multi-instance correctness (today the LRU is per-process).

**How:**
- **Image proxy:** ✅ done (in-memory LRU + immutable `Cache-Control`). Still to do: `ETag` + optional CDN.
- **Credit:** tiny in-process TTL cache (a few seconds) if the badge polls frequently.
- When Redis exists (O2), centralize caches there for multi-instance correctness.

**Effort:** image caching done; ETag/CDN ~1 h. **Risk:** low. **Payoff:** much faster image loads, less Drive traffic (already realized for repeat loads).

---

## O9. Memory & buffer discipline under load

**Why:** Generation holds large buffers (PNGs 1–1.5 MB each, PDFs of full decks) in memory; many concurrent generations multiply this. `express.json({ limit:'5mb' })` + multer uploads add more.

**Current:** No explicit cap on concurrent in-memory buffers beyond O1 (once added). PDFs and per-slide PNGs are all held until upload completes.

**After:** Bounded peak memory; large artifacts streamed rather than fully buffered where possible.

**How:** O1 (concurrency cap) is the primary control. Additionally: free buffers promptly (don't keep slide PNG buffers after upload), stream Drive uploads (already uses `Readable.from`), and tune Piscina `maxThreads`/`idleTimeout` to the box. Set a container memory limit + `--max-old-space-size` so a runaway is contained, not host-killing.

**Effort:** ~half a day. **Risk:** low. **Payoff:** survives bursts without OOM.

---

## O10. Observability (metrics, structured logs, health)

**Why:** Today diagnosis is `console.log` grep (that's how the ECONNRESET issue surfaced). At scale you need to *see* latency, error rates, queue depth, and credit burn.

**Current:** `console.log`/`console.warn` everywhere; `/health` returns a static ok.

**After:** Structured logs (JSON), per-stage timing, counters for external-call failures/retries, queue depth (O2), and a richer health/readiness probe (DB connected, Redis connected).

**How:**
- Swap `console` for a structured logger (pino) with request IDs.
- Emit timing around each pipeline stage (research/write/render/upload/publish) — you already log stage boundaries; attach durations.
- Expose Prometheus-style `/metrics` (or push to a hosted APM). BullMQ's `@bull-board` gives queue visibility for free.
- `/health` → check DB + Redis + worker liveness.

**Effort:** ~1 day. **Risk:** low. **Payoff:** you can actually find the next ECONNRESET-class issue in seconds.

---

## O11. Rate limiting & abuse protection

**Why:** Generation is expensive (LLM credit + CPU). An unauthenticated burst on `/cron` or a logged-in user spamming generate can drain credit and pin CPU.

**Current:** No request rate limiting. `/cron` is secret-protected; `/image/:fileId` is fully public.

**After:** Per-user and per-IP rate limits on the expensive endpoints; the public image proxy protected from hotlink abuse.

**How:** `express-rate-limit` (in-memory now, Redis store under O2) on `/generate`, `/carousel/generate`, `/manual`, `/ai/*`. Per-user generation quota (ties into the credit ledger). Validate `fileId` shape on the image proxy and rate-limit it.

**Effort:** ~2–3 h. **Risk:** low. **Payoff:** protects credit + CPU from abuse and accidental loops.

---

## O12. Deterministic font rendering + glyph-safety  ✅ DONE

**Why:** Two problems came with the font-style feature (F14). (1) resvg doesn't use the OS font menu like a browser — it only renders fonts you hand it. Relying on "Arial" worked on Windows dev but silently fell back to a serif on a bare Linux server, so output wasn't reproducible. (2) Bundled fonts are *latin subsets*; any character the AI emits that isn't in the font (en-dash, non-breaking space, curly quote, `→`, emoji) rasterized as a "tofu" box (▯) — a visible defect that would force the user to regenerate.

**Current (after):**
- **Bundled fonts loaded once.** `constants/fonts.js` reads the 10 vendored `.ttf` files (~440 KB) into **buffers a single time per worker** and passes them to resvg via `fontBuffers` with `loadSystemFonts: false`. So: identical pixels on any host, **no per-render disk I/O**, and a flat ~440 KB resident per worker (cheaper than the old `loadSystemFonts: true` which scanned the whole OS font dir).
- **Glyph-safety pass.** `sanitizeRenderText` (codepoint-based, applied inside `esc()` — the one point every text node flows through in both renderers) maps typographic specials to safe glyphs (`–`→`-`, `…`→`...`, `→`→`->`, exotic spaces→space, curly quotes→straight) and drops anything still outside the safe Latin set. Claude's freehand SVG text nodes are sanitized too (`sanitizeSvgTextNodes`). The carousel footer heart/arrow are SVG shapes, not glyphs.

**What it affects:** `constants/fonts.js`, `infographic.service.js`, `carouselSlide.service.js`, `render.worker.js` + `renderPool.service.js` (both rasterize paths use the shared `resvgFontOption()`), `agent.service.js` (Claude SVG sanitized). Output bytes change only where a special char is normalized — **no effect on generated content/text**.

**Is it safe?** Yes. Pure string ops + vendored open-licensed (OFL) fonts; no new dependency, no external call, no LinkedIn surface. Negligible weight.

**Effort:** done. **Risk:** very low. **Payoff:** reproducible cross-host rendering + zero broken-glyph boxes across all 5 font presets (no forced regenerations).

---

## Recommended sequence

| Step | Optimization | Effort | Risk | Payoff | When |
|------|--------------|--------|------|--------|------|
| O12 | Font rendering + glyph-safety | done | very low | reproducible render, no tofu | ✅ **done** |
| O2 | Job queue (in-process → BullMQ) | done | medium | decouple, retry-safe, job UI | ✅ **done** (worker-split pending) |
| O8 | Image proxy caching | done | low | fast image loads | ✅ **done** (ETag/CDN pending) |
| O3 | External-call retries/reuse | done + ~3h | low | fewer load failures | **finish Tavily/LinkedIn** |
| O1 | Render concurrency cap | 30 min | very low | predictable latency, no OOM | **now** |
| O4 | DB indexes (scheduler compound!) | 1 h | very low | flat latency at scale | **now** |
| O6 | Cut redundant LLM/DB work + prompt cache | half day | low | latency + big credit savings | soon |
| O11 | Rate limiting | 2–3 h | low | abuse/credit protection | soon |
| O7 | Keep-alive + timeouts | 2 h | low | lower per-call latency | soon |
| O5 | Scheduler out-of-process / locked | half day | med | safe multi-instance | before scaling to >1 instance |
| O9 | Memory discipline | half day | low | burst survival | with O2 worker-split |
| O10 | Observability | 1 day | low | operability | ongoing |

**Done:** O12 (fonts) · O2 (job queue, in-process; split worker out for horizontal scale) · O8 image proxy cache · most of O3. **Do now (cheap, high-value):** O1 + O4 + finish O3 (Tavily/LinkedIn retries). **Next:** O6/O11/O7. **The architectural step:** split the O2 worker into its own process (+ O5 scheduler lock) once real concurrency arrives — that's what unlocks scaling beyond one box. All of these change *where/when/how many/how resilient* — none change the generated output text.
