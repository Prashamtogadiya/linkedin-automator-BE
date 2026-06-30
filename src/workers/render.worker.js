// ─────────────────────────────────────────────────────────────────────────────
// Render worker (runs on a Piscina worker thread, OFF the main event loop).
//
// resvg's .render() is synchronous native code and pdfkit is synchronous JS — on
// the main thread they block every other request for their whole duration (a
// mesh slide at 2160px was ~0.7s, an 8-slide deck several seconds). Running them
// here keeps the API server + scheduler responsive and uses multiple CPU cores.
//
// Output is byte-identical to running the same calls inline — only the thread
// changes. One default export, dispatched by `task`.
// ─────────────────────────────────────────────────────────────────────────────
const { Resvg } = require('@resvg/resvg-js');
const { renderImageCarouselPdf, renderCarouselPdf } = require('../services/carousel.service');
const { resvgFontOption } = require('../constants/fonts');

module.exports = async ({ task, ...args }) => {
  switch (task) {
    case 'rasterize': {
      const { svg, width, background } = args;
      // Bundled fonts (resvgFontOption) so the chosen font renders identically
      // on any host — resvg doesn't read the OS font menu like a browser does.
      const opts = { fitTo: { mode: 'width', value: width }, font: resvgFontOption() };
      if (background) opts.background = background;
      return new Resvg(svg, opts).render().asPng();
    }
    case 'imagePdf':
      // Piscina structured-clones Buffers into Uint8Arrays across the thread
      // boundary; pdfkit's doc.image() requires real Buffers — coerce them back.
      return renderImageCarouselPdf((args.buffers || []).map((b) => (Buffer.isBuffer(b) ? b : Buffer.from(b))));
    case 'textPdf':
      return renderCarouselPdf(args.slides, args.opts || {});
    default:
      throw new Error(`[render.worker] Unknown task: ${task}`);
  }
};
