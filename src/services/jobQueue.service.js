// ---------------------------------------------------------------------------
// F6 — Background job queue.
//
// Heavy generation (post / carousel / image variants) takes 10-40s. Run inline,
// it holds the HTTP request open the whole time → client timeouts, lost work on
// a deploy/crash, no retries, no status. This module moves that work behind a
// job: the controller ENQUEUES and returns 202 + { jobId }; the client polls
// GET /agent/jobs/:id until the job is completed/failed.
//
// TWO BACKENDS, chosen automatically — NO setup required to use the feature:
//   • BullMQ + Redis  → used ONLY if REDIS_URL is set AND `bullmq`/`ioredis` are
//     installed. Durable across restarts, retries, horizontal scale.
//   • In-process      → the default. A Map of jobs run on setImmediate. Gives the
//     exact same enqueue→poll contract (so the request no longer blocks 10-40s)
//     without any external dependency. Loses in-flight jobs on restart; that
//     durability is what the Redis upgrade buys.
//
// To upgrade later: `npm i bullmq ioredis`, set REDIS_URL — no code changes.
// ---------------------------------------------------------------------------
const crypto = require('crypto');
const { logger, fmtDuration } = require('../utils/logger');

// jobType -> async (payload, { onProgress }) => JSON-serializable result.
const handlers = {};
function registerHandler(type, fn) {
  handlers[type] = fn;
}

// ── In-process backend ──────────────────────────────────────────────────────
const memJobs = new Map(); // id -> record
const MEM_TTL_MS = 60 * 60 * 1000; // keep finished jobs for 1h so polls can read them
const MEM_MAX = 500;

function pruneMem() {
  const now = Date.now();
  for (const [id, r] of memJobs) {
    if (r.finishedAt && now - r.finishedAt > MEM_TTL_MS) memJobs.delete(id);
  }
  // Hard cap: drop oldest finished jobs if we somehow blew past the limit.
  if (memJobs.size > MEM_MAX) {
    const finished = [...memJobs.values()].filter((r) => r.finishedAt).sort((a, b) => a.finishedAt - b.finishedAt);
    for (const r of finished.slice(0, memJobs.size - MEM_MAX)) memJobs.delete(r.id);
  }
}

function memEnqueue(type, payload) {
  const id = crypto.randomUUID();
  const rec = {
    id,
    type,
    owner: payload?.linkedinUserId ?? null,
    status: 'queued',
    progress: 0,
    progressLabel: 'Queued',
    result: null,
    error: null,
    createdAt: Date.now(),
    finishedAt: null,
  };
  memJobs.set(id, rec);
  logger.info('Jobs', `queued ${type} ${id}`);
  // Run async so the HTTP handler returns immediately.
  setImmediate(async () => {
    const t0 = Date.now();
    rec.status = 'active';
    rec.progress = 5;
    rec.progressLabel = 'Starting';
    logger.info('Jobs', `started ${type} ${id}`);
    try {
      const onProgress = (pct, label) => {
        if (Number.isFinite(pct)) rec.progress = Math.max(rec.progress, Math.min(99, Math.round(pct)));
        if (label) rec.progressLabel = label;
      };
      rec.result = await handlers[type](payload, { onProgress });
      rec.status = 'completed';
      rec.progress = 100;
      rec.progressLabel = 'Done';
      logger.info('Jobs', `completed ${type} ${id} in ${fmtDuration(Date.now() - t0)}`);
    } catch (err) {
      rec.error = err instanceof Error ? err.message : String(err);
      rec.status = 'failed';
      logger.error('Jobs', `failed ${type} ${id} after ${fmtDuration(Date.now() - t0)}: ${rec.error}`);
    } finally {
      rec.finishedAt = Date.now();
      pruneMem();
    }
  });
  return id;
}

function memGet(id) {
  const r = memJobs.get(id);
  if (!r) return null;
  return {
    id: r.id,
    type: r.type,
    owner: r.owner,
    status: r.status,
    progress: r.progress,
    progressLabel: r.progressLabel,
    result: r.status === 'completed' ? r.result : null,
    error: r.error,
  };
}

// ── BullMQ backend (optional) ───────────────────────────────────────────────
function tryInitBull() {
  if (!process.env.REDIS_URL) return null;
  try {
    const { Queue, Worker } = require('bullmq');
    const IORedis = require('ioredis');
    // BullMQ requires maxRetriesPerRequest=null; enableReadyCheck=false avoids a
    // startup race on some managed Redis providers. The shared connection is
    // reused by both the Queue (producer) and Worker (consumer).
    const connection = new IORedis(process.env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    // Surface connection problems clearly instead of silent buffering/hangs.
    connection.on('error', (err) => console.error(`[Jobs] Redis connection error: ${err.message}`));
    // Runs once on first connect (the event also fires on every reconnect).
    let setupDone = false;
    connection.on('connect', async () => {
      if (setupDone) return;
      setupDone = true;
      console.log('[Jobs] Redis connected.');
      // BullMQ needs maxmemory-policy=noeviction so jobs aren't evicted under
      // memory pressure (free tiers default to volatile-lru). Try to set it; many
      // managed providers block CONFIG, so fall back to a one-time hint.
      try {
        await connection.config('SET', 'maxmemory-policy', 'noeviction');
        console.log('[Jobs] Redis maxmemory-policy set to noeviction.');
      } catch {
        console.warn(
          "[Jobs] Could not set Redis eviction policy automatically (provider blocks CONFIG). " +
            "Set maxmemory-policy=noeviction in your Redis dashboard so jobs aren't evicted."
        );
      }
    });

    const queue = new Queue('agent-jobs', { connection });
    const worker = new Worker(
      'agent-jobs',
      async (job) => {
        const fn = handlers[job.name];
        if (!fn) throw new Error(`Unknown job type: ${job.name}`);
        const t0 = Date.now();
        logger.info('Jobs', `started ${job.name} ${job.id}`);
        const onProgress = (pct, label) => job.updateProgress({ pct: Math.round(pct), label });
        const result = await fn(job.data, { onProgress });
        logger.info('Jobs', `completed ${job.name} ${job.id} in ${fmtDuration(Date.now() - t0)}`);
        return result;
      },
      { connection, concurrency: Number(process.env.JOB_CONCURRENCY || 3) }
    );
    worker.on('failed', (job, err) =>
      logger.error('Jobs', `failed ${job?.name} ${job?.id}: ${err.message}`)
    );
    worker.on('error', (err) => logger.error('Jobs', `Worker error: ${err.message}`));
    console.log(`[Jobs] BullMQ + Redis backend active (concurrency ${Number(process.env.JOB_CONCURRENCY || 3)}).`);
    return { queue, worker, connection };
  } catch (err) {
    console.warn(`[Jobs] BullMQ init failed (${err.message}); falling back to in-process queue.`);
    return null;
  }
}

const bull = tryInitBull();
if (!bull) console.log('[Jobs] In-process job queue active (set REDIS_URL in .env for the durable BullMQ queue).');

function mapBullState(state) {
  if (state === 'completed') return 'completed';
  if (state === 'failed') return 'failed';
  if (state === 'active') return 'active';
  return 'queued'; // waiting | delayed | paused | unknown
}

// ── Public API ──────────────────────────────────────────────────────────────
async function enqueue(type, payload) {
  if (!handlers[type]) throw new Error(`Unknown job type: ${type}`);
  if (bull) {
    const job = await bull.queue.add(type, payload, {
      attempts: 1,
      removeOnComplete: { age: 3600, count: 500 },
      removeOnFail: { age: 3600 },
    });
    logger.info('Jobs', `queued ${type} ${job.id}`);
    return String(job.id);
  }
  return memEnqueue(type, payload);
}

async function getJob(id) {
  if (bull) {
    const job = await bull.queue.getJob(id);
    if (!job) return null;
    const status = mapBullState(await job.getState());
    const prog = job.progress;
    return {
      id: String(job.id),
      type: job.name,
      owner: job.data?.linkedinUserId ?? null,
      status,
      progress: typeof prog === 'object' && prog ? prog.pct || 0 : Number(prog) || 0,
      progressLabel: typeof prog === 'object' && prog ? prog.label || null : null,
      result: status === 'completed' ? job.returnvalue : null,
      error: status === 'failed' ? job.failedReason : null,
    };
  }
  return memGet(id);
}

module.exports = { enqueue, getJob, registerHandler, usingRedis: !!bull };
