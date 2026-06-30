// ─────────────────────────────────────────────────────────────────────────────
// Render pool — a shared Piscina worker-thread pool for all CPU-heavy
// rasterization / PDF work (resvg + pdfkit).
//
// These ops are synchronous and would otherwise block the single main thread,
// stalling every concurrent request (and the per-minute scheduler) while an
// image or carousel renders. Offloading them to worker threads keeps the event
// loop free and spreads the work across CPU cores. Output is byte-identical.
//
// If a worker ever fails to spin up (e.g. the native addon can't load in a
// thread), each call falls back to running inline on the main thread so a render
// never hard-fails — it just blocks as it did before.
// ─────────────────────────────────────────────────────────────────────────────
const path = require('path');
const os = require('os');

const PiscinaImport = require('piscina');
const Piscina = PiscinaImport.Piscina || PiscinaImport;

const { resvgFontOption } = require('../constants/fonts');

const pool = new Piscina({
  filename: path.resolve(__dirname, '../workers/render.worker.js'),
  // Leave one core for the main thread; always at least one worker.
  maxThreads: Math.max(1, (os.cpus().length || 2) - 1),
  idleTimeout: 30_000,
});

const toBuf = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v));

async function runOrInline(task, args, inline) {
  try {
    return toBuf(await pool.run({ task, ...args }));
  } catch (err) {
    console.warn(`[RenderPool] Worker '${task}' failed (${err.message}); rendering inline.`);
    return toBuf(await inline());
  }
}

// resvg in this environment has no Arial ExtraBold/Black face, so font-weight
// 800/900/"bolder" silently falls back to a SERIF — which made some headings
// render bold-sans (700) and others serif (800), looking like "some bold, some
// not". Clamp every heavy weight to 700 so ALL bold text uses one consistent
// sans face. Applied to every SVG (Claude freehand, code infographics, carousel).
function normalizeFontWeights(svg) {
  return String(svg).replace(/font-weight\s*=\s*(["'])\s*(?:800|900|bolder)\s*\1/gi, 'font-weight="700"');
}

/** Rasterize an SVG string → PNG Buffer (off the main thread). */
function rasterize(svg, width, background) {
  svg = normalizeFontWeights(svg);
  return runOrInline('rasterize', { svg, width, background }, () => {
    const { Resvg } = require('@resvg/resvg-js');
    const opts = { fitTo: { mode: 'width', value: width }, font: resvgFontOption() };
    if (background) opts.background = background;
    return new Resvg(svg, opts).render().asPng();
  });
}

/** Build a document PDF from pre-rendered PNG page buffers. */
function imageCarouselPdf(buffers) {
  return runOrInline('imagePdf', { buffers }, () =>
    require('./carousel.service').renderImageCarouselPdf(buffers)
  );
}

/** Build a simple text-slide PDF (pdfkit fallback path). */
function textCarouselPdf(slides, opts) {
  return runOrInline('textPdf', { slides, opts }, () =>
    require('./carousel.service').renderCarouselPdf(slides, opts || {})
  );
}

module.exports = { rasterize, imageCarouselPdf, textCarouselPdf, pool };
