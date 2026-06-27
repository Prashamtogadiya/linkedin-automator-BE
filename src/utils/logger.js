// ---------------------------------------------------------------------------
// Production-grade logging — zero dependencies.
//
//   • Every line carries an ISO timestamp + level (+ scope), e.g.
//       2026-06-28T10:21:04.512Z INFO  [Agent] Draft ready in 18.4s
//   • Levels filtered by LOG_LEVEL (error|warn|info|debug; default info).
//   • Pretty + colorized on a TTY; set LOG_FORMAT=json for one JSON object per
//     line (ready for Datadog / Loki / CloudWatch ingestion).
//   • installConsolePatch() upgrades EVERY existing console.* call across the
//     whole backend to this format — so legacy "[Scope] msg" logs get timestamps
//     and levels for free, with no rewrite.
//   • logger.time(scope, label) → returns end() that logs the elapsed duration,
//     for "this step took this long" timing.
// ---------------------------------------------------------------------------
const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const LEVEL = LEVELS[(process.env.LOG_LEVEL || 'info').toLowerCase()] ?? LEVELS.info;
const JSON_MODE = (process.env.LOG_FORMAT || '').toLowerCase() === 'json';
const COLOR = !JSON_MODE && process.stdout.isTTY;

// Capture the real console BEFORE any patching so the logger and the patched
// console both write through one un-patched sink (no double formatting).
const raw = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug ? console.debug.bind(console) : console.log.bind(console),
};

const COLORS = {
  error: '\x1b[31m', // red
  warn: '\x1b[33m', // yellow
  info: '\x1b[36m', // cyan
  debug: '\x1b[90m', // grey
  dim: '\x1b[2m',
  reset: '\x1b[0m',
};

/** Human-friendly duration: 850ms → "850ms", 18400ms → "18.4s". */
function fmtDuration(ms) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60000);
  const s = Math.round((ms % 60000) / 1000);
  return `${m}m${s}s`;
}

function write(level, parts, meta) {
  if (LEVELS[level] > LEVEL) return;
  const ts = new Date().toISOString();
  const msg = parts.filter((p) => p !== undefined && p !== null).map(String).join(' ');
  const sink = level === 'error' ? raw.error : level === 'warn' ? raw.warn : raw.log;

  if (JSON_MODE) {
    sink(JSON.stringify({ t: ts, level, msg, ...(meta && typeof meta === 'object' ? meta : {}) }));
    return;
  }

  const tag = level.toUpperCase().padEnd(5);
  if (COLOR) {
    const c = COLORS[level] || '';
    let line = `${COLORS.dim}${ts}${COLORS.reset} ${c}${tag}${COLORS.reset} ${msg}`;
    if (meta && typeof meta === 'object' && Object.keys(meta).length) line += ` ${COLORS.dim}${JSON.stringify(meta)}${COLORS.reset}`;
    sink(line);
  } else {
    let line = `${ts} ${tag} ${msg}`;
    if (meta && typeof meta === 'object' && Object.keys(meta).length) line += ` ${JSON.stringify(meta)}`;
    sink(line);
  }
}

const logger = {
  error: (scope, msg, meta) => write('error', [`[${scope}]`, msg], meta),
  warn: (scope, msg, meta) => write('warn', [`[${scope}]`, msg], meta),
  info: (scope, msg, meta) => write('info', [`[${scope}]`, msg], meta),
  debug: (scope, msg, meta) => write('debug', [`[${scope}]`, msg], meta),
  /**
   * Start a timer. Returns end(msg?, level?) which logs "<msg> in <duration>".
   *   const done = logger.time('Agent', 'Draft generation');
   *   ... // work
   *   done('Draft ready');            // → [Agent] Draft ready in 18.4s
   */
  time(scope, label) {
    const start = process.hrtime.bigint();
    return (msg, level = 'info') => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      write(level, [`[${scope}]`, msg || label, 'in', fmtDuration(ms)]);
      return ms;
    };
  },
  fmtDuration,
};

/**
 * Wrap console.* so legacy calls across the whole backend gain timestamps +
 * levels. A leading "[Scope] " in the message is preserved as-is. Idempotent.
 */
let patched = false;
function installConsolePatch() {
  if (patched) return;
  patched = true;
  console.log = (...a) => write('info', a);
  console.info = (...a) => write('info', a);
  console.warn = (...a) => write('warn', a);
  console.error = (...a) => write('error', a);
  console.debug = (...a) => write('debug', a);
}

module.exports = { logger, installConsolePatch, fmtDuration };
