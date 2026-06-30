// ---------------------------------------------------------------------------
// Cohesive carousel-slide renderer.
//
// Image-style carousels USED to render each slide as a standalone cover
// infographic (full eyebrow→hero→flow→cards→pills→footer). That made every
// slide an independent, over-stuffed poster with no shared design language and
// no narrative flow — the opposite of a real PDF carousel.
//
// This renderer instead draws ONE designed slide in a SHARED design system so a
// whole deck reads as a single swipeable document:
//   • same palette / left accent bar / slide counter / progress bar on every slide
//   • cover slide  → big hook title + subtitle + swipe cue
//   • content slide→ ONE idea: title + 2-3 scannable bullets (+ optional stat)
//   • cta slide    → takeaway + question + brand handle + save cue
//
// Layout is 100% code-driven with a single vertical cursor + fixed gaps, so
// elements can NEVER overlap or overflow. sketch_notes gets its own hand-drawn
// treatment (rough filter, ruled paper, highlighter swashes, doodle sparkles)
// instead of looking identical to the flat themes.
//
// Square 1080x1080 to match renderImageCarouselPdf's full-bleed pages.
//
// NOTE: this is the IMAGE-slide path only. Text slides (renderCarouselPdf in
// carousel.service.js) are untouched.
// ---------------------------------------------------------------------------

const { iconSvg, esc, wrap, tspans } = require('./infographic.service');
const { resolveGradient } = require('../constants/gradients');
const { resolveFonts } = require('../constants/fonts');

const SIZE = 1080;
const PAD = 84;
const CONTENT_BOTTOM = SIZE - 116; // everything stays above the footer/progress bar
// Font families are resolved per-render from the chosen preset and carried on the
// palette object (p.hfont = headings, p.font = body) — see buildCarouselSlideSvg.

// Square-slide palettes — mirror the on-screen CarouselPreview + text-PDF
// palettes so the image deck matches the app's look across all themes.
const PALETTES = {
  dark_tech:     { bg: '#262624', bg2: '#30302e', fg: '#e6edf7', accent: '#38bdf8', accent2: '#818cf8', muted: '#8a8a86', dark: true },
  dark_gold:     { bg: '#0a0a0a', bg2: '#1a1100', fg: '#f5f5f5', accent: '#f5a623', accent2: '#ffd700', muted: '#8a8a8a', dark: true },
  light_blue:    { bg: '#f0f8ff', bg2: '#ddeeff', fg: '#0b2545', accent: '#1565c0', accent2: '#0288d1', muted: '#5b7088', dark: false },
  pastel_purple: { bg: '#f5f0ff', bg2: '#ebe0f5', fg: '#2a1b3d', accent: '#7c3aed', accent2: '#c026d3', muted: '#7a6e90', dark: false },
  editorial:     { bg: '#fafaf5', bg2: '#f0ede6', fg: '#1a1a1a', accent: '#dc2626', accent2: '#1c1c1c', muted: '#6b6b66', dark: false },
  warm_cream:    { bg: '#fef9e7', bg2: '#fef0c3', fg: '#3a2e10', accent: '#d97706', accent2: '#b45309', muted: '#8a7a4a', dark: false },
  neon_aurora:   { bg: '#ffffff', bg2: '#faf5ff', fg: '#1a0b2e', accent: '#c026d3', accent2: '#0891b2', muted: '#8b7a9e', dark: false },
  emerald_lux:   { bg: '#ffffff', bg2: '#ecfdf5', fg: '#052e1a', accent: '#059669', accent2: '#d97706', muted: '#5f7d70', dark: false },
  sunset_coral:  { bg: '#fff5f0', bg2: '#ffe3d3', fg: '#4a1f12', accent: '#f97316', accent2: '#ec4899', muted: '#9e7a6a', dark: false },
  mono_slate:    { bg: '#fafafa', bg2: '#f4f4f5', fg: '#18181b', accent: '#6366f1', accent2: '#18181b', muted: '#71717a', dark: false },
  grid_light:    { bg: '#ffffff', bg2: '#fafafa', fg: '#111827', accent: '#1a1a1a', accent2: '#525252', muted: '#6b7280', dark: false },
  // Gradient themes — accent/accent2 overridden per chosen preset at render.
  gradient_mesh: { bg: '#0b0b14', bg2: '#12101e', fg: '#f5f3ff', accent: '#c4b5fd', accent2: '#ec4899', muted: '#9a92b5', dark: true },
  gradient_geo:  { bg: '#ffffff', bg2: '#faf8ff', fg: '#1a1330', accent: '#6d28d9', accent2: '#ec4899', muted: '#7c7391', dark: false },
  gradient_aurora:{ bg: '#ffffff', bg2: '#faf7fd', fg: '#1a1330', accent: '#6d28d9', accent2: '#a855f7', muted: '#7c7391', dark: false },
  sketch_notes:  { bg: '#fdfcf7', bg2: '#f7f4ea', fg: '#1f2937', accent: '#2563eb', accent2: '#16a34a', muted: '#6b7280', dark: false },
  cartoon_doodle:{ bg: '#ffffff', bg2: '#f3f4f6', fg: '#111827', accent: '#16a34a', accent2: '#2563eb', muted: '#6b7280', dark: false },
  dev_poster:    { bg: '#ffffff', bg2: '#f4f6fb', fg: '#0f1734', accent: '#4f46e5', accent2: '#ec4899', muted: '#64748b', dark: false },
};

const SKETCH_MARKERS = ['#2563eb', '#16a34a', '#dc2626', '#d97706', '#7c3aed'];

// Per-theme design language so each theme feels intentionally designed, not just
// recolored: editorial → sharp corners + square markers + ruled bands; pastel →
// multi-color bullets/accents (mind-map look); the rest → rounded + single accent.
const STYLE = {
  dark_tech:     { rx: 20, sq: false, multi: false, rule: false },
  dark_gold:     { rx: 18, sq: false, multi: false, rule: false },
  light_blue:    { rx: 18, sq: false, multi: false, rule: false },
  pastel_purple: { rx: 22, sq: false, multi: true, rule: false, palette: ['#7c3aed', '#2563eb', '#16a34a', '#db2777'] },
  editorial:     { rx: 6, sq: true, multi: false, rule: true },
  warm_cream:    { rx: 18, sq: false, multi: false, rule: false },
  neon_aurora:   { rx: 22, sq: false, multi: true,  rule: false, palette: ['#c026d3', '#7c3aed', '#0891b2', '#db2777'] },
  emerald_lux:   { rx: 18, sq: false, multi: false, rule: false },
  sunset_coral:  { rx: 20, sq: false, multi: true,  rule: false, palette: ['#f97316', '#ec4899', '#f59e0b', '#fb7185'] },
  mono_slate:    { rx: 8,  sq: true,  multi: false, rule: true },
  grid_light:    { rx: 14, sq: false, multi: false, rule: false },
  gradient_mesh: { rx: 22, sq: false, multi: false, rule: false },
  gradient_geo:  { rx: 18, sq: false, multi: false, rule: false },
  gradient_aurora:{ rx: 20, sq: false, multi: false, rule: false },
  sketch_notes:  { rx: 16, sq: false, multi: false, rule: false },
  cartoon_doodle:{ rx: 22, sq: false, multi: false, rule: false },
  dev_poster:    { rx: 14, sq: false, multi: true,  rule: false, palette: ['#4f46e5', '#ec4899', '#10b981', '#8b5cf6'] },
};

const accentAt = (st, p, i) => (st.multi ? st.palette[i % st.palette.length] : p.accent);

// Strip markdown/inline emphasis markers the LLM sometimes leaves in slide text
// (**bold**, *italic*, `code`, __x__, leading "#"/"-"/"•"). Without this, some
// slides render a literal "**Heading**" while others render "Heading" — which
// reads as "some headings are bold, some aren't". Now every heading renders in
// the SAME clean weight-700 face.
function cleanInline(s) {
  return String(s ?? '')
    .replace(/\*\*(.+?)\*\*/g, '$1')   // **bold**
    .replace(/__(.+?)__/g, '$1')       // __bold__
    .replace(/(?<!\w)\*(?!\s)(.+?)(?<!\s)\*(?!\w)/g, '$1') // *italic*
    .replace(/(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/g, '$1')   // _italic_
    .replace(/`([^`]+)`/g, '$1')       // `code`
    .replace(/^\s*#{1,6}\s+/gm, '')    // markdown headings
    .replace(/^\s*[-•]\s+/gm, '')      // stray list bullets
    .replace(/\*\*|__|`/g, '')         // any leftover orphan markers
    .trim();
}

// Sanitize every text field on a slide before rendering.
function sanitizeSlide(s) {
  if (!s || typeof s !== 'object') return s;
  const out = { ...s };
  if (out.title != null) out.title = cleanInline(out.title);
  if (out.body != null) out.body = cleanInline(out.body);
  if (out.eyebrow != null) out.eyebrow = cleanInline(out.eyebrow);
  if (Array.isArray(out.bullets)) out.bullets = out.bullets.map(cleanInline);
  if (out.stat && typeof out.stat === 'object') {
    out.stat = {
      ...out.stat,
      value: out.stat.value != null ? cleanInline(out.stat.value) : out.stat.value,
      label: out.stat.label != null ? cleanInline(out.stat.label) : out.stat.label,
    };
  }
  return out;
}

// Approx rendered text width (px) for an Arial run — used to place inline
// labels and highlighter swashes without overlap.
const textW = (s, size) => String(s).length * size * 0.55;

// Split a body string into scannable points when the model didn't supply
// bullets — sentence/clause boundaries, trimmed, capped.
function bulletsFromBody(body, max = 3) {
  return String(body ?? '')
    .split(/(?:[.;]\s+|•|\n|\s→\s)/)
    .map((s) => s.trim().replace(/[.;]+$/, ''))
    .filter((s) => s.length >= 3)
    .slice(0, max);
}

function sparkle(cx, cy, r, color) {
  return `<path d="M${cx} ${cy - r}L${cx + r * 0.32} ${cy - r * 0.32}L${cx + r} ${cy}L${cx + r * 0.32} ${cy + r * 0.32}L${cx} ${cy + r}L${cx - r * 0.32} ${cy + r * 0.32}L${cx - r} ${cy}L${cx - r * 0.32} ${cy - r * 0.32}Z" fill="${color}" opacity="0.6" filter="url(#rough)"/>`;
}

// Hand-drawn open circle doodle (margin decoration, sketch theme).
function doodleCircle(cx, cy, r, color) {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="2.4" opacity="0.5" filter="url(#rough)"/>`;
}

// Small hand-drawn cross/x doodle.
function doodleCross(cx, cy, r, color) {
  return `<path d="M${cx - r} ${cy - r}L${cx + r} ${cy + r}M${cx + r} ${cy - r}L${cx - r} ${cy + r}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" opacity="0.5" filter="url(#rough)"/>`;
}

// Short hand-drawn squiggle underline doodle.
function doodleSquiggle(x, y, w, color) {
  const q = w / 4;
  return `<path d="M${x} ${y}q${q} -7 ${q * 2} 0t${q * 2} 0" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" opacity="0.5" filter="url(#rough)"/>`;
}

// Black-and-white technical-grid background defs (grid_light theme) for a square
// slide: a fine line grid + "+" intersection ticks, a radial luminance mask
// (crisp center, fades at the borders) and a soft dark center vignette.
function gridSlideDefs() {
  return (
    `<pattern id="grid" width="44" height="44" patternUnits="userSpaceOnUse"><path d="M44 0H0V44" fill="none" stroke="#dadde3" stroke-width="1.2"/></pattern>` +
    `<pattern id="plus" width="88" height="88" patternUnits="userSpaceOnUse"><path d="M44 37V51M37 44H51" fill="none" stroke="#b7bcc6" stroke-width="1.8" stroke-linecap="round"/></pattern>` +
    `<radialGradient id="gfade" cx="50%" cy="42%" r="62%"><stop offset="0" stop-color="#ffffff" stop-opacity="1"/><stop offset="0.6" stop-color="#ffffff" stop-opacity="0.5"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>` +
    `<mask id="gmask"><rect width="${SIZE}" height="${SIZE}" fill="url(#gfade)"/></mask>` +
    `<radialGradient id="gctr" cx="50%" cy="40%" r="58%"><stop offset="0" stop-color="#1a1a1a" stop-opacity="0.06"/><stop offset="1" stop-color="#1a1a1a" stop-opacity="0"/></radialGradient>`
  );
}

// gradient_mesh (the "Glow Gradient" theme — dark glowing blobs) / gradient_geo
// square-slide background pieces, keyed to a preset.
//
// PERF: this dark glow used to use a big feGaussianBlur on large circles — that
// single filter cost ~10s per slide at 2160px (blur is O(radius·area·scale)). We
// get the SAME soft glow with radial-gradient "soft circles" (opaque center →
// transparent edge), which need no blur filter → ~20-30x faster, identical look.
function gradientSlideDefs(G, mesh) {
  if (!mesh) {
    return `<radialGradient id="gradR" cx="82%" cy="8%" r="95%"><stop offset="0" stop-color="${G.stops[0]}"/><stop offset="0.45" stop-color="${G.stops[1]}"/><stop offset="0.82" stop-color="${G.stops[2]}" stop-opacity="0.35"/><stop offset="1" stop-color="${G.stops[2]}" stop-opacity="0"/></radialGradient>`;
  }
  // A soft radial that mimics a blurred blob: full-ish center fading to nothing.
  const soft = (id, c) =>
    `<radialGradient id="${id}" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${c}" stop-opacity="0.95"/><stop offset="0.42" stop-color="${c}" stop-opacity="0.42"/><stop offset="0.72" stop-color="${c}" stop-opacity="0.12"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
  return (
    soft('gb0', G.stops[0]) + soft('gb1', G.stops[1]) + soft('gb2', G.stops[2]) +
    // Left + bottom scrims so left-aligned text stays crisp over the aurora.
    `<linearGradient id="gscrimL" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#07070e" stop-opacity="0.9"/><stop offset="0.5" stop-color="#07070e" stop-opacity="0.35"/><stop offset="1" stop-color="#07070e" stop-opacity="0"/></linearGradient>` +
    `<linearGradient id="gscrimB" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#07070e" stop-opacity="0.8"/><stop offset="0.32" stop-color="#07070e" stop-opacity="0"/></linearGradient>` +
    `<radialGradient id="gspot" cx="78%" cy="22%" r="70%"><stop offset="0" stop-color="#ffffff" stop-opacity="0.05"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>` +
    `<pattern id="gdot" width="27" height="27" patternUnits="userSpaceOnUse"><circle cx="1.3" cy="1.3" r="1.3" fill="#ffffff" opacity="0.05"/></pattern>`
  );
}

// "Glow Gradient" (key gradient_mesh): a near-black base with a vivid glow
// clustered to the TOP and RIGHT (away from the left-aligned text column), then directional scrims so
// the text always sits on near-black and stays crisp. Glows are radial-gradient
// circles (no blur filter) — their radius covers the spread the blur used to add.
function gradientMeshSlideBg(G) {
  const blob = (cx, cy, r, id, o) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id})" opacity="${o}"/>`;
  return (
    `<rect width="${SIZE}" height="${SIZE}" fill="#08080f"/>` +
    blob(SIZE * 0.74, SIZE * 0.06, 510, 'gb0', 0.72) +
    blob(SIZE * 1.02, SIZE * 0.32, 540, 'gb1', 0.74) +
    blob(SIZE * 0.5, SIZE * -0.06, 470, 'gb1', 0.5) +
    blob(SIZE * 0.18, SIZE * 1.04, 490, 'gb2', 0.62) +
    blob(SIZE * 0.98, SIZE * 0.92, 480, 'gb2', 0.5) +
    `<rect width="${SIZE}" height="${SIZE}" fill="url(#gdot)"/>` +
    `<rect width="${SIZE}" height="${SIZE}" fill="url(#gspot)"/>` +
    `<rect width="${SIZE}" height="${SIZE}" fill="url(#gscrimL)"/>` +
    `<rect width="${SIZE}" height="${SIZE}" fill="url(#gscrimB)"/>` +
    `<rect x="0" y="0" width="14" height="${SIZE}" fill="${G.onDark}"/>`
  );
}

function gradientGeoSlideBg(G) {
  const ring = (cx, cy, r, c, sw, o) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${c}" stroke-width="${sw}" opacity="${o}"/>`;
  const tri = (cx, cy, s, c, o) => `<path d="M${cx} ${cy - s}L${cx + s} ${cy + s * 0.85}L${cx - s} ${cy + s * 0.85}Z" fill="${c}" opacity="${o}"/>`;
  const dot = (cx, cy, r, c, o) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}" opacity="${o}"/>`;
  return (
    `<rect width="${SIZE}" height="${SIZE}" fill="#ffffff"/>` +
    `<rect width="${SIZE}" height="${SIZE}" fill="url(#gradR)" opacity="0.16"/>` +
    ring(SIZE - 50, 140, 120, G.stops[1], 15, 0.16) +
    ring(70, SIZE - 180, 90, G.stops[0], 13, 0.14) +
    tri(SIZE - 110, SIZE - 150, 58, G.stops[2], 0.12) +
    dot(120, SIZE - 110, 10, G.stops[0], 0.4) +
    dot(SIZE - 90, 70, 8, G.stops[1], 0.4) +
    `<rect x="0" y="0" width="14" height="${SIZE}" fill="${G.onLight}"/>`
  );
}

// gradient_aurora slot = the on-screen "Mesh Gradient" theme. Soft pastel blobs
// over a cream base. The PLACEMENT is selectable via meshLayout (see
// MESH_LAYOUTS): corners / bloom / band / mesh — modelled on the reference deck.
// Each blob is a radial gradient (opaque center → transparent edge) so it fades
// on its own; the 'mesh' layout additionally melts blobs under one heavy blur.
// A NEUTRAL film grain (light+dark speckle, so it textures without greying the
// page) adds noise; a dot block/column echoes the reference motif.
const MESH_LAYOUTS = ['corners', 'bloom', 'band', 'mesh'];

// === Mesh Gradient tunables — to retune, tell me the NAME and new value
// (e.g. "set aurora.grain to 0.4"). All live here so numbers are easy to quote.
const AURORA = {
  base: '#fbfaf6',   // [base]      page color behind the gradient (cream, not pure white)
  grain: 0.18,       // [grain]     film-grain strength 0..1
  grainFreq: 0.65,   // [grainFreq] grain coarseness — higher = finer speckle
  veil: 0.85,        // [veil]      left text-column scrim strength 0..1
  dot: 0.08,         // [dot]       reference dot-pattern opacity 0..1
  blobR: 550,        // [blobR]     default blob radius (px, canvas is 1080)
};

function gradientAuroraSlideDefs(G) {
  // soft blob = radial that fades to nothing by mid-radius (tight) so the blob
  // stays LOCAL to its anchor instead of washing the whole canvas.
  const soft = (id, c) =>
    `<radialGradient id="${id}" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${c}" stop-opacity="0.95"/><stop offset="0.32" stop-color="${c}" stop-opacity="0.5"/><stop offset="0.62" stop-color="${c}" stop-opacity="0.12"/><stop offset="0.85" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
  // film grain: fractal noise pulled into an alpha channel. We emit TWO copies
  // with different seeds — a dark (black) and a light (white) speckle — so the
  // overlay lightens AND darkens, keeping the page neutral (no grey cast) even
  // at high strength. resvg supports feTurbulence + feColorMatrix ('rough' path).
  // alpha = clamp(4*R - 2): uses ONE noise channel and thresholds it so only the
  // peaks show → SPARSE speckle (not a solid wash). Without this the alpha is
  // near-1 everywhere and the overlay just greys the page.
  const grain = (id, seed) =>
    `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="${AURORA.grainFreq}" numOctaves="2" stitchTiles="stitch" seed="${seed}" result="t"/><feColorMatrix in="t" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  4 0 0 0 -2"/></filter>`;
  return (
    soft('gmb0', G.stops[0]) + soft('gmb1', G.stops[1]) + soft('gmb2', G.stops[2]) +
    grain('gmGrainD', 7) + grain('gmGrainL', 31) +
    // heavy blur used only by the 'mesh' (full-canvas) layout — userSpaceOnUse +
    // a FIXED wide region (never objectBoundingBox, which makes resvg panic on a
    // degenerate bbox) so the large-stdDeviation blur can spread past the edges.
    `<filter id="gmesh" filterUnits="userSpaceOnUse" x="${-SIZE * 0.4}" y="${-SIZE * 0.4}" width="${SIZE * 1.8}" height="${SIZE * 1.8}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="84"/></filter>` +
    // dot grid motif from the reference deck.
    `<pattern id="gmDot" width="30" height="30" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="3" fill="${G.onLight}" opacity="${AURORA.dot}"/></pattern>` +
    // left scrim keeps the text column + accent bar crisp over any blob bleed.
    `<linearGradient id="gmVeilL" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${AURORA.base}" stop-opacity="${AURORA.veil}"/><stop offset="0.4" stop-color="${AURORA.base}" stop-opacity="${(AURORA.veil * 0.4).toFixed(2)}"/><stop offset="1" stop-color="${AURORA.base}" stop-opacity="0"/></linearGradient>`
  );
}

// gradient_aurora background. layout selects the blob PLACEMENT; per slide we
// ROTATE which gradient stop lands on each blob so consecutive slides read
// distinct. Grain overlay adds texture; left scrim protects the text column.
function gradientAuroraSlideBg(G, index, total, layout = 'corners') {
  const blob = (fx, fy, r, id, o) =>
    `<circle cx="${(SIZE * fx).toFixed(1)}" cy="${(SIZE * fy).toFixed(1)}" r="${r}" fill="url(#${id})" opacity="${o}"/>`;
  // Monochrome mesh: EVERY blob uses the chosen primary color (G.stops[0] →
  // gmb0). No per-slide rotation, so the page reads as ONE color on every slide
  // (cover → cta), never a per-slide mixture. Depth comes from placement +
  // opacity, not hue.
  const id0 = 'gmb0';
  const id1 = 'gmb0';
  const id2 = 'gmb0';
  const R = AURORA.blobR;
  const isCover = index === 0;
  // dot block (lower-left corner) + dot column (mid-left) — reference motifs.
  const dotBlock = `<rect x="${PAD}" y="${SIZE - PAD - 180}" width="180" height="180" fill="url(#gmDot)"/>`;
  const dotCol = `<rect x="${PAD}" y="${(SIZE * 0.46).toFixed(0)}" width="120" height="${(SIZE * 0.34).toFixed(0)}" fill="url(#gmDot)"/>`;

  let field;
  if (layout === 'mesh') {
    // full-canvas pastel mesh: 6 large discs melted under one blur, then
    // pastelized — the ONLY layout that intentionally covers the whole page.
    const disc = (fx, fy, r, id, o) =>
      `<circle cx="${(SIZE * fx).toFixed(1)}" cy="${(SIZE * fy).toFixed(1)}" r="${r}" fill="url(#${id})" opacity="${o}"/>`;
    const mesh =
      disc(0.04, 0.02, 600, id0, 0.95) + disc(1.0, 0.04, 600, id2, 0.95) +
      disc(0.98, 0.52, 560, id1, 0.9) + disc(0.9, 1.0, 600, id0, 0.9) +
      disc(0.04, 1.0, 600, id1, 0.9) + disc(0.5, 0.46, 580, id2, 0.8);
    field = `<g filter="url(#gmesh)">${mesh}</g>`;
  } else if (layout === 'bloom') {
    // DECK-ACCURATE (mirrors ref-for-svg-2.pdf page by page):
    //  • cover (slide 1) → warm bloom in the BOTTOM-RIGHT corner (pg00).
    //  • every other slide → pastel band along the TOP + a left dot column (pg01+).
    field = isCover
      ? blob(0.82, 1.04, R + 280, id0, 0.95) +  // bottom-right bloom core
        blob(1.04, 0.78, R + 80, id1, 0.6) +     // up the right edge
        blob(0.58, 1.06, R, id2, 0.4) +          // spread toward bottom-center
        dotBlock
      : blob(0.08, -0.04, R + 20, id0, 0.9) +    // top-left
        blob(0.5, -0.06, R + 60, id1, 0.85) +    // top-center
        blob(0.95, -0.02, R + 40, id2, 0.9) +    // top-right
        dotCol;
  } else if (layout === 'band') {
    // colored band along the TOP edge (anchored just above it), fading down.
    field =
      blob(0.08, -0.04, R + 20, id0, 0.9) +
      blob(0.5, -0.06, R + 60, id1, 0.85) +
      blob(0.95, -0.02, R + 40, id2, 0.9) + dotBlock;
  } else {
    // 'corners' (default): contained blobs hugging each corner + right edge so
    // the center of the canvas stays clear.
    field =
      blob(0.0, 0.0, R, id0, 0.92) +     // top-left
      blob(1.0, 0.0, R, id2, 0.92) +     // top-right
      blob(1.02, 0.5, R - 40, id1, 0.82) + // mid-right
      blob(0.94, 1.02, R, id0, 0.88) +   // bottom-right
      blob(0.0, 1.0, R, id1, 0.88) +     // bottom-left
      dotBlock;
  }

  return (
    `<rect width="${SIZE}" height="${SIZE}" fill="${AURORA.base}"/>` +
    field +
    (layout === 'mesh' ? `<rect width="${SIZE}" height="${SIZE}" fill="${AURORA.base}" opacity="0.4"/>` : '') +
    // neutral film grain: dark + light speckle (see gradientAuroraSlideDefs).
    `<rect width="${SIZE}" height="${SIZE}" fill="#000000" filter="url(#gmGrainD)" opacity="${AURORA.grain.toFixed(3)}"/>` +
    `<rect width="${SIZE}" height="${SIZE}" fill="#ffffff" filter="url(#gmGrainL)" opacity="${(AURORA.grain * 0.9).toFixed(3)}"/>` +
    `<rect width="${SIZE}" height="${SIZE}" fill="url(#gmVeilL)"/>` +
    `<rect x="0" y="0" width="14" height="${SIZE}" fill="${G.onLight}"/>`
  );
}

function defs(p, sketch, grid, extraDefs = '') {
  return (
    `<defs>` +
    `<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${p.bg}"/><stop offset="0.55" stop-color="${p.bg2}"/><stop offset="1" stop-color="${p.bg}"/>` +
    `</linearGradient>` +
    `<filter id="glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="9"/></filter>` +
    (sketch
      ? `<filter id="rough" x="-6%" y="-6%" width="112%" height="112%"><feTurbulence type="turbulence" baseFrequency="0.013" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="3" xChannelSelector="R" yChannelSelector="G"/></filter>`
      : '') +
    (grid ? gridSlideDefs() : '') +
    extraDefs +
    `</defs>`
  );
}

function background(p, sketch, grid, gradBg) {
  if (gradBg) return gradBg;
  const out = [`<rect width="${SIZE}" height="${SIZE}" fill="${p.dark ? 'url(#bg)' : p.bg}"/>`];

  if (grid) {
    // Line grid + "+" intersection ticks, crisp in the center and fading to the
    // borders (luminance mask), over a soft dark center vignette.
    out.push(`<rect width="${SIZE}" height="${SIZE}" fill="url(#grid)" mask="url(#gmask)"/>`);
    out.push(`<rect width="${SIZE}" height="${SIZE}" fill="url(#plus)" mask="url(#gmask)"/>`);
    out.push(`<rect width="${SIZE}" height="${SIZE}" fill="url(#gctr)"/>`);
    out.push(`<rect x="0" y="0" width="14" height="${SIZE}" fill="${p.accent}"/>`);
    return out.join('');
  }

  if (sketch) {
    // Ruled-paper feel: faint horizontal guide lines + a left margin rule, then
    // scattered doodle sparkles around the EDGES only (never over text).
    for (let ly = 150; ly < SIZE - 120; ly += 128) {
      out.push(`<line x1="40" y1="${ly}" x2="${SIZE - 40}" y2="${ly}" stroke="#e7e2d2" stroke-width="1" opacity="0.6"/>`);
    }
    out.push(`<line x1="70" y1="30" x2="70" y2="${SIZE - 30}" stroke="#f0c9c0" stroke-width="1.5" opacity="0.5"/>`);
    // Scattered margin doodles (sparkles + open circles + crosses + squiggles)
    // kept to the left gutter / right column / corners so they never sit over
    // text — gives the deck a genuinely hand-annotated sketch feel.
    const M = SKETCH_MARKERS;
    out.push(
      // right column
      sparkle(SIZE - 52, 140, 13, M[2]) +
      doodleCircle(SIZE - 44, 250, 9, M[0]) +
      sparkle(SIZE - 60, 360, 8, M[3]) +
      doodleCross(SIZE - 48, 470, 8, M[4]) +
      sparkle(SIZE - 54, SIZE - 360, 11, M[1]) +
      doodleCircle(SIZE - 46, SIZE - 250, 8, M[2]) +
      // left gutter
      sparkle(44, 300, 10, M[1]) +
      doodleCross(42, 430, 8, M[3]) +
      sparkle(46, 560, 9, M[4]) +
      doodleCircle(42, 700, 8, M[0]) +
      sparkle(48, 840, 10, M[2]) +
      // bottom corners
      doodleCircle(54, SIZE - 150, 9, M[1]) +
      doodleSquiggle(SIZE - 150, SIZE - 130, 64, M[3]) +
      sparkle(SIZE - 118, SIZE - 150, 12, M[3])
    );
    // Hand-drawn left accent bar (marker stroke, not a flat fill).
    out.push(`<rect x="0" y="0" width="16" height="${SIZE}" fill="${p.accent}" filter="url(#rough)"/>`);
    return out.join('');
  }

  if (p.dark) {
    out.push(`<circle cx="${SIZE - 40}" cy="110" r="240" fill="${p.accent}" opacity="0.07"/>`);
    out.push(`<circle cx="20" cy="${SIZE - 120}" r="190" fill="${p.accent2}" opacity="0.06"/>`);
  } else {
    out.push(`<circle cx="${SIZE - 40}" cy="100" r="210" fill="${p.accent}" opacity="0.05"/>`);
  }
  // Left accent bar — the constant that ties the whole deck together.
  out.push(`<rect x="0" y="0" width="14" height="${SIZE}" fill="${p.accent}"/>`);
  return out.join('');
}

// Slide counter (top-right) + progress segments + brand/swipe footer — drawn on
// EVERY slide so the deck reads as one continuous document.
function chrome(p, sketch, index, total, brandHandle) {
  const out = [];
  out.push(
    `<text x="${SIZE - PAD}" y="${PAD + 10}" text-anchor="end" font-family="${p.hfont}" font-size="26" font-weight="700" fill="${p.muted}">${index + 1} / ${total}</text>`
  );

  const segGap = 8;
  const segY = SIZE - 66;
  const segTotalW = SIZE - PAD * 2;
  const segW = (segTotalW - segGap * (total - 1)) / total;
  const restFill = p.dark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.12)';
  const rough = sketch ? ' filter="url(#rough)"' : '';
  for (let i = 0; i < total; i++) {
    out.push(
      `<rect x="${PAD + i * (segW + segGap)}" y="${segY}" width="${segW.toFixed(2)}" height="6" rx="3" fill="${i <= index ? p.accent : restFill}"${rough}/>`
    );
  }

  if (brandHandle) {
    out.push(
      `<text x="${PAD}" y="${SIZE - 30}" font-family="${p.font}" font-size="24" font-weight="700" fill="${p.muted}">${esc(String(brandHandle).slice(0, 60))}</text>`
    );
  }
  const isLast = index === total - 1;
  // Footer cue. The heart/arrow are drawn as SVG PATHS, never font glyphs: the
  // bundled latin subsets don't include U+2665 (♥) or U+2192 (→), so as text
  // they would render as tofu boxes on every slide. Shapes are font-independent.
  const cue = p.accent;
  const baseY = SIZE - 30;
  if (isLast) {
    const label = 'Save';
    const lw = textW(label, 24);
    const hx = SIZE - PAD - lw - 20; // heart center, left of the word
    out.push(
      `<path transform="translate(${hx.toFixed(1)} ${SIZE - 49})" d="M0 6C0 2 -3 0 -6 0C-10 0 -12 3 -12 6C-12 11 -6 15 0 19C6 15 12 11 12 6C12 3 10 0 6 0C3 0 0 2 0 6Z" fill="${cue}"/>` +
      `<text x="${SIZE - PAD}" y="${baseY}" text-anchor="end" font-family="${p.hfont}" font-size="24" font-weight="700" fill="${cue}">${label}</text>`
    );
  } else {
    out.push(
      `<text x="${SIZE - PAD - 30}" y="${baseY}" text-anchor="end" font-family="${p.hfont}" font-size="24" font-weight="700" fill="${cue}">Swipe</text>` +
      `<path d="M${SIZE - PAD - 24} ${SIZE - 38}h20m-7 -7l7 7l-7 7" fill="none" stroke="${cue}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`
    );
  }
  return out.join('');
}

function iconTile(p, st, sketch, name, x, y, size = 88, color) {
  const inner = Math.round(size * 0.5);
  const col = color || p.accent;
  if (sketch) {
    return (
      `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="16" fill="#ffffff"/>` +
      `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="16" fill="${col}" opacity="0.12" filter="url(#rough)"/>` +
      `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="16" fill="none" stroke="${col}" stroke-width="2.6" filter="url(#rough)"/>` +
      iconSvg(name, x + (size - inner) / 2, y + (size - inner) / 2, inner, col, true)
    );
  }
  const halo = p.dark
    ? `<circle cx="${x + size / 2}" cy="${y + size / 2}" r="${size * 0.55}" fill="${col}" opacity="0.4" filter="url(#glow)"/>`
    : '';
  return (
    halo +
    `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${st.sq ? 6 : 20}" fill="${col}" opacity="${p.dark ? 0.18 : 0.12}"/>` +
    (st.sq ? `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="6" fill="none" stroke="${col}" stroke-width="2"/>` : '') +
    iconSvg(name, x + (size - inner) / 2, y + (size - inner) / 2, inner, col)
  );
}

// Short accent underline that anchors a title block (a small designed detail
// that lifts every theme). Editorial uses a heavier full rule.
function titleRule(p, st, x, y, color) {
  const c = color || p.accent;
  return st.rule
    ? `<line x1="${x}" y1="${y}" x2="${x + 120}" y2="${y}" stroke="${c}" stroke-width="5"/>`
    : `<rect x="${x}" y="${y}" width="84" height="6" rx="3" fill="${c}"/>`;
}

// Highlighter swash behind a title line (sketch only).
function highlighter(x, yBaseline, lineW, size, color) {
  const h = size * 0.92;
  return `<rect x="${x - 6}" y="${yBaseline - size * 0.78}" width="${Math.min(lineW + 16, SIZE - PAD - x + 6)}" height="${h}" rx="8" fill="${color}" opacity="0.22" filter="url(#rough)"/>`;
}

// Render a wrapped title block at a given baseline, returning the y AFTER it.
// Adds highlighter swashes in sketch mode.
function titleBlock(out, p, sketch, text, x, baseline, size, maxChars, maxLines, color) {
  const lines = wrap(text, maxChars, maxLines);
  const lh = size * 1.12;
  if (sketch) {
    lines.forEach((ln, i) => out.push(highlighter(x, baseline + i * lh, textW(ln, size), size, p.accent)));
  }
  out.push(
    // weight 700 (not 800): resvg has no Arial ExtraBold face and silently falls
    // back to a serif at 800 — 700 matches the installed Arial Bold (sans) so the
    // whole heading renders in one consistent bold-sans face.
    `<text x="${x}" y="${baseline}" font-family="${p.hfont}" font-size="${size}" font-weight="700" fill="${color}">${tspans(lines, x, '1.12em')}</text>`
  );
  return baseline + (lines.length - 1) * lh;
}

// Fit a free-form paragraph into a box WITHOUT truncating: try the largest font
// size whose word-wrap fits availH; fall back to the min size (more lines) so it
// never hard-cuts with an "…". Returns { lines, size } for direct rendering.
function fitParagraph(text, { maxW, availH, max, min = 20, lhFactor = 1.36, charW = 0.55 }) {
  const t = String(text ?? '').trim();
  if (!t) return { lines: [], size: max };
  for (let size = max; size >= min; size -= 2) {
    const maxChars = Math.max(8, Math.floor(maxW / (size * charW)));
    const lines = wrap(t, maxChars, Infinity); // Infinity → wrap returns all lines, no '…'
    if (lines.length * size * lhFactor <= availH) return { lines, size };
  }
  const size = min;
  const maxChars = Math.max(8, Math.floor(maxW / (size * charW)));
  return { lines: wrap(t, maxChars, Infinity), size };
}

// ── COVER (slide 1): the hook. Big title + subtitle, no bullets. ─────────────
function renderCover(p, st, sketch, { title, body, eyebrow }) {
  const out = [];
  let y = 300;
  const eye = String(eyebrow || '').toUpperCase().slice(0, 28);
  if (eye) {
    // Accent kicker bar + eyebrow on one row. Bar centered on the eyebrow's
    // optical middle (≈ baseline − 0.36·fontSize) so dash and text sit level.
    out.push(`<rect x="${PAD}" y="${y - 13}" width="${st.sq ? 0 : 46}" height="6" rx="3" fill="${p.accent}"/>`);
    out.push(
      `<text x="${PAD + (st.sq ? 0 : 64)}" y="${y}" font-family="${p.hfont}" font-size="28" font-weight="700" letter-spacing="3" fill="${p.accent}">${esc(eye)}</text>`
    );
    y += 70;
  }
  const titleEnd = titleBlock(out, p, sketch, title, PAD, y + 60, 80, 18, 4, p.fg);
  // Title underline (skip for sketch — highlighter already does the job).
  if (!sketch) out.push(titleRule(p, st, PAD, titleEnd + 30, p.accent));
  y = titleEnd + 84;
  // Auto-fit the subtitle so a long hook shrinks to fit instead of truncating.
  const sub = fitParagraph(body, { maxW: SIZE - PAD * 2, availH: CONTENT_BOTTOM - y, max: 34, min: 22, lhFactor: 1.4 });
  if (sub.lines.length) {
    out.push(
      `<text x="${PAD}" y="${y}" font-family="${p.font}" font-size="${sub.size}" font-weight="400" fill="${p.muted}">${tspans(sub.lines, PAD, '1.4em')}</text>`
    );
  }
  return out.join('');
}

// ── CONTENT (middle): ONE idea — title + scannable bullets (+ optional stat). ─
function renderContent(p, st, sketch, grid, index, { title, body, icon, bullets, stat }) {
  const out = [];
  // Big faint slide-number watermark for a sense of sequence.
  out.push(
    `<text x="${SIZE - 30}" y="300" text-anchor="end" font-family="${p.hfont}" font-size="300" font-weight="800" fill="${p.accent}" opacity="${sketch ? 0.05 : 0.06}">${String(index + 1).padStart(2, '0')}</text>`
  );

  const tileY = PAD + 26;
  const tileSize = 92;
  out.push(iconTile(p, st, sketch, icon || 'bolt', PAD, tileY, tileSize));

  // Title baseline well below the icon tile (no overlap).
  let y = titleBlock(out, p, sketch, title, PAD, tileY + tileSize + 78, 52, 26, 2, p.accent);
  // Underline + a faint full-width divider that separates title from bullets.
  // The full-width divider is skipped on the grid theme: it collides with the
  // background grid lines and reads as a stray doubled line.
  if (!sketch) {
    out.push(titleRule(p, st, PAD, y + 26, p.accent));
    if (!grid) {
      out.push(`<line x1="${PAD}" y1="${y + 52}" x2="${SIZE - PAD}" y2="${y + 52}" stroke="${p.fg}" stroke-width="1" opacity="0.1"/>`);
    }
    y += 34;
  }

  // Big hero stat is OFF: a giant number on every content slide (e.g. "10X",
  // "300ms", "100ms" lifted from the topic) dominated the layout and ruled the
  // design. The metric still lives in the bullets. Flip SHOW_HERO_STAT to re-
  // enable; the guard below keeps it to a short metric token (digit, <=8 chars)
  // so it can never hard-truncate mid-word like the old "200 API ca".
  const SHOW_HERO_STAT = false;
  const statVal = stat && stat.value != null ? String(stat.value).trim() : '';
  const validStat = SHOW_HERO_STAT && /\d/.test(statVal) && statVal.length <= 8;
  if (validStat) {
    y += 96;
    const val = statVal;
    out.push(
      `<text x="${PAD}" y="${y}" font-family="${p.hfont}" font-size="88" font-weight="800" fill="${p.fg}">${esc(val)}</text>`
    );
    // 0.7 width factor for the heavy 800-weight number (wide glyphs like % / x)
    // + a 44px gap so the label never kisses the number.
    const labX = PAD + Math.round(val.length * 88 * 0.7) + 44;
    const labChars = Math.max(6, Math.floor((SIZE - PAD - labX) / (30 * 0.55)));
    const labLines = wrap(stat.label || '', labChars, 2);
    const labStart = y - 30 - (labLines.length - 1) * 19; // vertically centered on the number
    out.push(
      `<text x="${labX}" y="${labStart}" font-family="${p.font}" font-size="30" font-weight="600" fill="${p.muted}">${tspans(labLines, labX, '1.3em')}</text>`
    );
  }

  const list = (Array.isArray(bullets) && bullets.length ? bullets : bulletsFromBody(body)).slice(0, 3);
  y += 74;
  const bodySize = 34;
  let bi = 0;
  for (const raw of list) {
    if (y > CONTENT_BOTTOM) break; // never spill past the footer
    const lines = wrap(raw, 40, 2);
    const mc = accentAt(st, p, bi); // pastel cycles colors; others single accent
    if (sketch) {
      // Hand-drawn check-tick marker.
      out.push(
        `<path d="M${PAD} ${y - 14}l9 10 16 -22" fill="none" stroke="${mc}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" filter="url(#rough)"/>`
      );
    } else if (st.sq) {
      out.push(`<rect x="${PAD}" y="${y - 21}" width="16" height="16" fill="${mc}"/>`);
    } else {
      out.push(`<circle cx="${PAD + 9}" cy="${y - 12}" r="9" fill="${mc}"/>`);
    }
    out.push(
      `<text x="${PAD + 42}" y="${y}" font-family="${p.font}" font-size="${bodySize}" font-weight="500" fill="${p.fg}">${tspans(lines, PAD + 42, '1.34em')}</text>`
    );
    y += (lines.length - 1) * (bodySize * 1.34) + 78;
    bi++;
  }
  return out.join('');
}

// ── CTA (last slide): takeaway + question + handle + follow cue. ─────────────
function renderCta(p, st, sketch, { title, body, icon, brandHandle, brandHandleType }) {
  const out = [];
  const tileY = 250;
  out.push(iconTile(p, st, sketch, icon || 'rocket', PAD, tileY, 96));

  const titleEnd = titleBlock(out, p, sketch, title, PAD, tileY + 96 + 86, 70, 18, 3, p.fg);
  if (!sketch) out.push(titleRule(p, st, PAD, titleEnd + 28, p.accent));
  let y = titleEnd + 80;

  // Auto-fit the CTA copy so a long sign-off shrinks to fit (above the brand
  // pill) instead of getting truncated with an "…" on the final slide.
  const bodyAvailH = (CONTENT_BOTTOM - y) - (brandHandle ? 96 : 0);
  const bodyFit = fitParagraph(body, { maxW: SIZE - PAD * 2, availH: bodyAvailH, max: 36, min: 22, lhFactor: 1.36 });
  if (bodyFit.lines.length) {
    out.push(
      `<text x="${PAD}" y="${y}" font-family="${p.font}" font-size="${bodyFit.size}" font-weight="500" fill="${p.accent}">${tspans(bodyFit.lines, PAD, '1.36em')}</text>`
    );
    y += (bodyFit.lines.length - 1) * (bodyFit.size * 1.36) + 78;
  }

  if (brandHandle && y < CONTENT_BOTTOM - 60) {
    const t = String(brandHandle).slice(0, 60);
    // Account → "Follow @x" CTA. Topic → plain topic tag (can't "follow" a topic).
    const label = brandHandleType === 'topic' ? t : 'Follow ' + t;
    // Shrink the font (28→18) so a long handle/topic fits the content width
    // instead of overflowing the slide — pill never exceeds the text column.
    const maxW = SIZE - PAD * 2;
    let fs = 28;
    while (fs > 18 && textW(label, fs) + 56 > maxW) fs -= 1;
    const w = Math.min(textW(label, fs) + 56, maxW);
    const ty = y + 30 + fs * 0.34; // vertical-center the baseline in the 60px pill
    if (sketch) {
      out.push(
        `<rect x="${PAD}" y="${y}" width="${w}" height="60" rx="30" fill="${p.accent}" opacity="0.14" filter="url(#rough)"/>` +
        `<rect x="${PAD}" y="${y}" width="${w}" height="60" rx="30" fill="none" stroke="${p.accent}" stroke-width="2.6" filter="url(#rough)"/>` +
        `<text x="${PAD + w / 2}" y="${ty}" text-anchor="middle" font-family="${p.hfont}" font-size="${fs}" font-weight="700" fill="${p.accent}">${esc(label)}</text>`
      );
    } else {
      out.push(
        `<rect x="${PAD}" y="${y}" width="${w}" height="60" rx="30" fill="${p.accent}"/>` +
        `<text x="${PAD + w / 2}" y="${ty}" text-anchor="middle" font-family="${p.hfont}" font-size="${fs}" font-weight="700" fill="${p.dark ? p.bg : '#ffffff'}">${esc(label)}</text>`
      );
    }
  }
  return out.join('');
}

/**
 * Renders ONE carousel slide as a square SVG in the shared deck design system.
 *
 * @param {{title?:string, body?:string, kind?:'cover'|'content'|'cta',
 *          eyebrow?:string, icon?:string, bullets?:string[],
 *          stat?:{value?:string,label?:string}|null}} slide
 * @param {{colorTheme?:string, brandHandle?:string|null, index:number, total:number}} opts
 * @returns {string} raw SVG
 */
function buildCarouselSlideSvg(slide, { colorTheme = 'dark_tech', brandHandle = null, brandHandleType = 'account', index = 0, total = 1, gradientPreset = 'indigo', meshLayout = 'corners', fontStyle = 'classic' } = {}) {
  const layout = MESH_LAYOUTS.includes(meshLayout) ? meshLayout : 'corners';
  const fonts = resolveFonts(fontStyle);
  const sketch = colorTheme === 'sketch_notes';
  const grid = colorTheme === 'grid_light';
  const gradientMesh = colorTheme === 'gradient_mesh';
  const gradientGeo = colorTheme === 'gradient_geo';
  const gradientAurora = colorTheme === 'gradient_aurora';
  const gradientTheme = gradientMesh || gradientGeo || gradientAurora;
  const G = resolveGradient(gradientPreset);

  let p = PALETTES[colorTheme] || PALETTES.dark_tech;
  if (gradientTheme) {
    p = { ...p, accent: gradientMesh ? G.onDark : G.onLight, accent2: gradientMesh ? G.stops[2] : G.stops[0] };
  }
  // Carry the chosen font pairing on the palette so every slide helper (which
  // already receives `p`) can use p.hfont for titles/labels and p.font for body.
  p = { ...p, font: fonts.body, hfont: fonts.heading };
  const st = STYLE[colorTheme] || STYLE.dark_tech;
  const s = sanitizeSlide(slide || {});
  const kind = s.kind || (index === 0 ? 'cover' : index === total - 1 ? 'cta' : 'content');

  let body;
  if (kind === 'cover') body = renderCover(p, st, sketch, s);
  else if (kind === 'cta') body = renderCta(p, st, sketch, { ...s, brandHandle, brandHandleType });
  else body = renderContent(p, st, sketch, grid, index, s);

  // Editorial: thin ruled bands top + bottom for a newspaper feel.
  const rules = st.rule && !sketch
    ? `<line x1="${PAD}" y1="${PAD - 18}" x2="${SIZE - PAD}" y2="${PAD - 18}" stroke="${p.fg}" stroke-width="2"/>`
    : '';

  const gradBg = gradientTheme
    ? (gradientAurora ? gradientAuroraSlideBg(G, index, total, layout) : gradientMesh ? gradientMeshSlideBg(G) : gradientGeoSlideBg(G))
    : null;
  const gradDefs = gradientTheme
    ? (gradientAurora ? gradientAuroraSlideDefs(G) : gradientSlideDefs(G, gradientMesh))
    : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    defs(p, sketch, grid, gradDefs) +
    background(p, sketch, grid, gradBg) +
    rules +
    body +
    chrome(p, sketch, index, total, brandHandle) +
    `</svg>`
  );
}

module.exports = { buildCarouselSlideSvg, CAROUSEL_SLIDE_PALETTES: PALETTES, MESH_LAYOUTS };
