# Scaling the image / carousel render pipeline

This doc explains the two **next** scaling steps for our rendering pipeline —
**(3) a concurrency cap** and **(4) a background job queue** — what they are, why
we need them, and how they work. It assumes the two changes we already shipped:

- **(1) Mesh gradient: blur → radial gradients.** The mesh theme used a large
  `feGaussianBlur` on big circles; that single filter cost **~10 s per slide** at
  2160px (Gaussian blur is `O(radius · area · scale)`). We replaced it with
  radial‑gradient "soft circles" (opaque center → transparent edge) — same glow,
  **~13× faster** (≈0.75 s/slide), no blur filter.
- **(2) Worker‑thread pool (Piscina).** `resvg.render()` is synchronous native
  code and `pdfkit` is synchronous JS — on the main thread they block **every**
  other request for their whole duration. We moved all rasterization + PDF
  building to a `Piscina` worker pool (`src/services/renderPool.service.js` +
  `src/workers/render.worker.js`). The event loop stays free; slides rasterize in
  parallel across CPU cores; output is byte‑identical.

> Note: `sharp` is **not** a concern — it already runs async on libuv's
> threadpool, off the main thread.

After (1) + (2), a single generation no longer freezes the server. But two gaps
remain under real traffic, which (3) and (4) close.

---

## (3) Concurrency cap (a render semaphore)

### Why we need it
The worker pool has a **fixed** number of threads (`maxThreads = CPU cores − 1`).
If 20 users hit "generate" at once, Piscina happily **queues all 20 tasks**, but:

- Each task still wants a CPU core. With more in‑flight work than cores, the OS
  time‑slices between them → **every** render gets slower (throughput is fixed by
  cores; piling on more work only adds context‑switching overhead).
- Memory balloons: each queued task holds its SVG strings / PNG buffers (a
  2160px PNG is ~1–1.5 MB; an 8‑slide deck ~10 MB) in memory until it runs.
- A burst can starve the box (CPU at 100%, RAM climbing), which hurts unrelated
  requests and can OOM‑kill the process.

A concurrency cap makes the system **degrade gracefully**: instead of trying to do
everything at once and getting slower for everyone, it does N at a time and makes
the rest **wait in a short, bounded line**.

### What it does
A counting **semaphore** (limit = small N, e.g. 2–4) wraps each generation's
heavy section. Only N renders run concurrently; additional ones `await` their turn
and start the moment a slot frees. Total time for the batch is roughly the same
(cores are the bottleneck either way), but **latency is predictable**, memory is
bounded, and the box never thrashes.

This is complementary to the worker pool, not a replacement:
- The **pool** decides *which thread* runs a task (off the main loop).
- The **cap** decides *how many* generations are allowed in flight at once.

### How it works (implementation sketch)
Use the tiny [`p-limit`](https://github.com/sindresorhus/p-limit) library (one
function, no deps) — or a hand‑rolled semaphore.

```js
// src/services/renderLimit.service.js
const pLimit = require('p-limit');

// Allow ~ (cores - 1) heavy generations at once; tune by load testing.
const os = require('os');
const limit = pLimit(Math.max(2, (os.cpus().length || 2) - 1));

module.exports = { limit };
```

Then wrap the heavy part of each generation entry point:

```js
const { limit } = require('./renderLimit.service');

// In AgentService.generateDraft / generateCarousel, around the image/slide work:
const buffer = await limit(() => renderPool.rasterize(svg, 2400, bg));
// or wrap the whole renderCarouselToPdf(...) call.
```

Refinements:
- **Bound the queue.** If too many are already waiting (e.g. `limit.pendingCount`
  exceeds a threshold), return HTTP `429 Too Many Requests` / "try again in a
  moment" instead of queuing forever. Protects against abuse / thundering herds.
- **Per‑user fairness (optional).** A per‑user sub‑limit (e.g. 1 in‑flight
  generation per user) stops one user from monopolizing all slots.

### Tradeoffs / cost
- **Effort:** ~30 minutes. One small module + a wrapper at 2–3 call sites.
- **Risk:** very low — purely a gate; output unchanged.
- **Limitation:** still **in‑process**. If the single Node process dies (deploy,
  crash, OOM), in‑flight generations are lost, and you can't scale renders beyond
  one machine. That's what (4) solves.

**Adopt when:** you start seeing concurrent generations (even a handful) and want
predictable latency + a safety valve. Cheap insurance; worth doing early.

---

## (4) Background job queue (BullMQ + Redis + worker process)

### Why we need it
(2) and (3) keep the **web process** responsive, but generation is still done
*inside the request* on the same machine/process as the API. That has ceilings:

- **Coupling:** a long generation (research + LLM + render can be 10–40 s) holds
  an HTTP connection open. Long requests are fragile (client timeouts, proxy/LB
  idle limits, retries that double‑spend LLM credits).
- **No horizontal scale:** all rendering competes for *one* box's cores. You can't
  add capacity without adding web servers (expensive, and they'd each need the
  render stack).
- **Deploys/crashes lose work:** restart the web process mid‑generation and the
  draft is gone; the user just sees an error.
- **No retries / backpressure / visibility:** a transient failure (HF down, Drive
  429) fails the whole request instead of retrying; you can't see a backlog or
  rate‑limit producers.

A job queue **decouples** "ask for a post" from "do the heavy work." The API
becomes a thin producer; dedicated **worker processes** consume jobs and do the
rendering. This is the standard architecture for any product doing real
background compute.

### What it does
- The API endpoint **enqueues a job** (`{ userId, topic, theme, ... }`) into Redis
  and immediately returns a `jobId` (HTTP 202). No long‑held request.
- One or more **worker processes** (separate from the web server) pull jobs and run
  the existing `AgentService.generateCarousel` / `generatePostImage` pipeline.
- The frontend **polls** `GET /jobs/:id` (or subscribes via SSE/websocket) for
  status: `queued → active → completed (draft id)` / `failed (reason)`. Our UI
  already shows a "generating…" state, so this fits naturally.
- The queue gives you **retries with backoff**, **rate limiting**, **priorities**,
  **concurrency control per worker**, and a **dashboard** for free.

### How it works (architecture)
```
                 ┌──────────────┐   enqueue    ┌─────────┐
  Browser ──────▶│  Web (API)   │ ───────────▶ │  Redis  │  (BullMQ queue)
        ▲        │  producer    │              │ (jobs)  │
        │ poll   └──────────────┘              └─────────┘
        │ /jobs/:id                                  │ pull
        │                                            ▼
        │                                   ┌──────────────────┐
        └────────────── status ─────────────│  Worker process  │  consumer
                                            │  generate + render│  (1..N, scale out)
                                            │  (uses Piscina    │
                                            │   pool internally)│
                                            └──────────────────┘
```

Implementation sketch with [BullMQ](https://docs.bullmq.io/):

```js
// queue.js (shared)
const { Queue } = require('bullmq');
const connection = { host: process.env.REDIS_HOST, port: 6379 };
const genQueue = new Queue('generate', { connection });
module.exports = { genQueue, connection };
```

```js
// API controller — produce a job, return immediately
const job = await genQueue.add('carousel', { linkedinUserId, topic, colorTheme, ... }, {
  attempts: 3,                       // retry transient failures
  backoff: { type: 'exponential', delay: 4000 },
  removeOnComplete: 1000, removeOnFail: 5000,
});
res.status(202).json({ jobId: job.id });
```

```js
// worker.js — a SEPARATE process: `node src/worker.js`
const { Worker } = require('bullmq');
const { AgentService } = require('./services/agent.service');
const { connection } = require('./queue');

new Worker('generate', async (job) => {
  const { name, data } = job;            // name: 'carousel' | 'post'
  const post = name === 'carousel'
    ? await AgentService.generateCarousel(data)
    : await AgentService.generateDraft(data);
  return { postId: String(post._id) };   // becomes job.returnvalue
}, { connection, concurrency: 2 });      // per-worker concurrency (replaces the in-proc cap)
```

```js
// status endpoint
const job = await genQueue.getJob(req.params.id);
res.json({ state: await job.getState(), result: job.returnvalue, reason: job.failedReason });
```

Notes:
- The **worker still uses the Piscina render pool** internally — the queue handles
  *job‑level* distribution; the pool handles *thread‑level* CPU offload. They
  stack.
- **Scale out** by running more worker processes/containers (e.g. on Railway/
  Render/Fly: a separate "worker" service). Web stays small and snappy; render
  capacity scales independently with traffic.
- **One worker can be the same box** to start (just a second process) and split to
  its own machine later — no code change.
- BullMQ ships an admin UI (`@bull-board/express`) to watch the queue, retry, and
  inspect failures.

### Tradeoffs / cost
- **Effort:** ~half a day to a day. New infra (Redis), a producer/consumer split,
  a status endpoint, and a frontend change from "await the response" to "enqueue +
  poll."
- **Infra:** requires a **Redis** instance (managed Redis is cheap/standard).
- **Flow change (not output change):** the *API shape* changes (202 + poll) but the
  generated image/PDF bytes are identical. The current synchronous flow could even
  be preserved by awaiting job completion server‑side if desired, though pure
  enqueue+poll is the robust choice.
- **Operational surface:** one more moving piece to deploy and monitor.

**Adopt when:** generations are frequent/long enough that holding requests open is
risky, you want retries + visibility, or you need to scale rendering beyond one
box. It's the "real product" step — do it once concurrency is regularly non‑trivial
or you're scaling to multiple instances.

---

## Recommended sequence

| Step | Status | Effort | Risk | Payoff |
|------|--------|--------|------|--------|
| 1. Mesh blur → radial gradients | ✅ done | — | — | 13× faster mesh, same look |
| 2. Worker pool (Piscina) | ✅ done | — | — | Non‑blocking, multi‑core, parallel slides |
| 3. Concurrency cap (`p-limit`) | ▶ next | ~30 min | very low | Predictable latency, bounded memory, 429 safety valve |
| 4. Job queue (BullMQ + Redis) | later | ~1 day | medium | Decoupled, retries, horizontal scale, deploy‑safe |

Do **3** soon (cheap insurance). Reach for **4** when traffic/concurrency grows or
you scale to multiple instances. All four keep the rendered output byte‑identical —
they change *where/when/how many* renders run, never *what* they produce.
