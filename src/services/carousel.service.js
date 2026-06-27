const PDFDocument = require('pdfkit');

// Slide palettes keyed by the app's colorTheme. Mirrors the cover-image themes
// so a carousel matches the look of generated images.
const PALETTES = {
  dark_tech: { bg: '#262624', fg: '#e6edf7', accent: '#38bdf8', muted: '#8a8a86' },
  dark_gold: { bg: '#0a0a0a', fg: '#f5f5f5', accent: '#f5a623', muted: '#8a8a8a' },
  light_blue: { bg: '#f0f8ff', fg: '#0b2545', accent: '#1565c0', muted: '#5b7088' },
  pastel_purple: { bg: '#f5f0ff', fg: '#2a1b3d', accent: '#7c3aed', muted: '#7a6e90' },
  editorial: { bg: '#fafaf5', fg: '#1a1a1a', accent: '#dc2626', muted: '#6b6b66' },
  warm_cream: { bg: '#fef9e7', fg: '#3a2e10', accent: '#d97706', muted: '#8a7a4a' },
  neon_aurora: { bg: '#ffffff', fg: '#1a0b2e', accent: '#c026d3', muted: '#8b7a9e' },
  emerald_lux: { bg: '#ffffff', fg: '#052e1a', accent: '#059669', muted: '#5f7d70' },
  sunset_coral: { bg: '#fff5f0', fg: '#4a1f12', accent: '#f97316', muted: '#9e7a6a' },
  mono_slate: { bg: '#fafafa', fg: '#18181b', accent: '#6366f1', muted: '#71717a' },
  grid_light: { bg: '#ffffff', fg: '#111827', accent: '#1a1a1a', muted: '#6b7280' },
  sketch_notes: { bg: '#fdfcf7', fg: '#1f2937', accent: '#2563eb', muted: '#6b7280' },
  cartoon_doodle: { bg: '#ffffff', fg: '#111827', accent: '#16a34a', muted: '#6b7280' },
  dev_poster: { bg: '#ffffff', fg: '#0f1734', accent: '#4f46e5', muted: '#64748b' },
};

const SIZE = 1080; // square slides
const MARGIN = 90;

/**
 * Renders carousel slides to a square multi-page PDF (one slide per page) and
 * returns the bytes. No external fonts — uses pdfkit's built-in Helvetica.
 *
 * @param {{title?:string, body?:string}[]} slides
 * @param {{colorTheme?:string, brandHandle?:string|null}} opts
 * @returns {Promise<Buffer>}
 */
function renderCarouselPdf(slides, { colorTheme = 'dark_tech', brandHandle = null } = {}) {
  const theme = PALETTES[colorTheme] || PALETTES.dark_tech;
  const list = (slides || []).filter((s) => (s && (s.title || s.body)));
  if (list.length === 0) throw new Error('[Carousel] No slides to render.');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [SIZE, SIZE], margin: 0 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    list.forEach((slide, i) => {
      if (i > 0) doc.addPage({ size: [SIZE, SIZE], margin: 0 });

      // Background
      doc.rect(0, 0, SIZE, SIZE).fill(theme.bg);
      // Accent bar (left)
      doc.rect(0, 0, 14, SIZE).fill(theme.accent);

      const contentW = SIZE - MARGIN * 2;

      // Slide counter (top-right)
      doc
        .fillColor(theme.muted)
        .font('Helvetica-Bold')
        .fontSize(22)
        .text(`${i + 1} / ${list.length}`, MARGIN, MARGIN, { width: contentW, align: 'right' });

      // Title
      let y = MARGIN + 70;
      if (slide.title) {
        doc.fillColor(theme.accent).font('Helvetica-Bold').fontSize(i === 0 ? 64 : 50);
        doc.text(String(slide.title), MARGIN, y, { width: contentW });
        y = doc.y + 28;
      }

      // Body
      if (slide.body) {
        doc.fillColor(theme.fg).font('Helvetica').fontSize(i === 0 ? 30 : 32);
        doc.text(String(slide.body), MARGIN, y, { width: contentW, lineGap: 8 });
      }

      // Footer: brand handle (left) + swipe hint (right, except last slide)
      const footerY = SIZE - MARGIN - 10;
      if (brandHandle) {
        doc.fillColor(theme.muted).font('Helvetica-Bold').fontSize(22);
        doc.text(String(brandHandle), MARGIN, footerY, { width: contentW, align: 'left' });
      }
      if (i < list.length - 1) {
        doc.fillColor(theme.accent).font('Helvetica-Bold').fontSize(22);
        doc.text('Swipe →', MARGIN, footerY, { width: contentW, align: 'right' });
      }
    });

    doc.end();
  });
}

/**
 * Builds a PDF from pre-rendered slide images (one image per page, full-bleed
 * square). Used by the image-style carousel. Each entry is a PNG/JPEG Buffer.
 *
 * @param {Buffer[]} imageBuffers
 * @returns {Promise<Buffer>}
 */
function renderImageCarouselPdf(imageBuffers) {
  const imgs = (imageBuffers || []).filter((b) => b && b.length);
  if (imgs.length === 0) throw new Error('[Carousel] No slide images to render.');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [SIZE, SIZE], margin: 0 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    imgs.forEach((buf, i) => {
      if (i > 0) doc.addPage({ size: [SIZE, SIZE], margin: 0 });
      // Cover the full square page; LinkedIn renders each page as one slide.
      doc.image(buf, 0, 0, { fit: [SIZE, SIZE], align: 'center', valign: 'center' });
    });

    doc.end();
  });
}

module.exports = { renderCarouselPdf, renderImageCarouselPdf, CAROUSEL_PALETTES: PALETTES };
