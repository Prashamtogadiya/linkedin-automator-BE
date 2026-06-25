// ---------------------------------------------------------------------------
// Deterministic infographic renderer (v4 — per-theme design language).
//
// Free/open models write good TEXT but are unreliable at absolute SVG LAYOUT.
// The model supplies structured CONTENT (JSON); we draw the SVG here with
// code-fixed positions — overlap-proof — but each theme gets its OWN design
// language so the result feels intentionally designed (like the freeform
// Claude/Opus infographic), not a recolored template:
//   • dark_tech / dark_gold → glowing accents behind icons + numbers
//   • pastel_purple         → multi-color cards (mind-map look)
//   • editorial             → sharp corners, strong ink borders, single red accent
//   • sketch_notes          → hand-drawn: rough borders, rotated sticky notes,
//                             marker colors, highlighter swash, doodle sparkles
// Shared lifts on ALL themes: section divider rules, a highlighted pivotal flow
// stage, labeled arrows, line-art icons.
//
// Canvas 1200x1500 to match the resvg render pipeline.
// ---------------------------------------------------------------------------

const { resolveGradient } = require('../constants/gradients');

const PALETTES = {
  dark_tech:    { dark: true,  bg: '#0b1220', bg2: '#111a2e', accent: '#38bdf8', accent2: '#818cf8' },
  dark_gold:    { dark: true,  bg: '#0a0a0a', bg2: '#1a1100', accent: '#f5a623', accent2: '#ffd700' },
  light_blue:   { dark: false, bg: '#f0f8ff', bg2: '#ddeeff', accent: '#1565c0', accent2: '#0288d1' },
  pastel_purple:{ dark: false, bg: '#f5f0ff', bg2: '#ebe0f5', accent: '#7c3aed', accent2: '#c026d3' },
  editorial:    { dark: false, bg: '#fafaf5', bg2: '#f0ede6', accent: '#dc2626', accent2: '#1c1c1c' },
  warm_cream:   { dark: false, bg: '#fef9e7', bg2: '#fef0c3', accent: '#d97706', accent2: '#b45309' },
  neon_aurora:  { dark: false, bg: '#ffffff', bg2: '#faf5ff', accent: '#c026d3', accent2: '#7c3aed' },
  emerald_lux:  { dark: false, bg: '#ffffff', bg2: '#ecfdf5', accent: '#059669', accent2: '#d97706' },
  sunset_coral: { dark: false, bg: '#fff5f0', bg2: '#ffe3d3', accent: '#f97316', accent2: '#ec4899' },
  mono_slate:   { dark: false, bg: '#fafafa', bg2: '#f4f4f5', accent: '#6366f1', accent2: '#18181b' },
  grid_light:   { dark: false, bg: '#ffffff', bg2: '#fafafa', accent: '#1a1a1a', accent2: '#525252' },
  // Gradient themes — accent/accent2 are overridden per chosen preset at render.
  gradient_mesh:{ dark: true,  bg: '#0b0b14', bg2: '#12101e', accent: '#a855f7', accent2: '#ec4899' },
  gradient_geo: { dark: false, bg: '#ffffff', bg2: '#faf8ff', accent: '#6d28d9', accent2: '#ec4899' },
  gradient_aurora:{ dark: false, bg: '#ffffff', bg2: '#faf7fd', accent: '#6d28d9', accent2: '#a855f7' },
  sketch_notes: { dark: false, bg: '#fdfcf7', bg2: '#f7f4ea', accent: '#2563eb', accent2: '#16a34a' },
};

// Per-theme design language. multi → cards/flow cycle a color set (mind-map);
// glow → soft halo behind icons; rx → card corner radius; border → optional
// strong card border (editorial); sketch handled separately.
const THEME_STYLE = {
  dark_tech:    { rx: 18, glow: true,  multi: false, palette: ['#38bdf8', '#818cf8', '#2dd4bf', '#a78bfa'] },
  dark_gold:    { rx: 16, glow: true,  multi: false, palette: ['#f5a623', '#ffd700', '#ff8c00', '#f5a623'] },
  light_blue:   { rx: 16, glow: false, multi: false, palette: ['#1565c0', '#0288d1', '#42a5f5', '#0d47a1'] },
  pastel_purple:{ rx: 20, glow: false, multi: true,  palette: ['#7c3aed', '#2563eb', '#16a34a', '#db2777'] },
  editorial:    { rx: 7,  glow: false, multi: false, palette: ['#dc2626', '#1c1c1c'], border: '#1c1c1c', borderW: 1.6 },
  warm_cream:   { rx: 18, glow: false, multi: false, palette: ['#d97706', '#f59e0b', '#b45309', '#92400e'] },
  neon_aurora:  { rx: 20, glow: false, multi: true,  palette: ['#c026d3', '#7c3aed', '#0891b2', '#db2777'] },
  emerald_lux:  { rx: 18, glow: false, multi: false, palette: ['#059669', '#d97706', '#0d9488', '#15803d'] },
  sunset_coral: { rx: 20, glow: false, multi: true,  palette: ['#f97316', '#ec4899', '#f59e0b', '#fb7185'] },
  mono_slate:   { rx: 10, glow: false, multi: false, palette: ['#6366f1', '#18181b'], border: '#e4e4e7', borderW: 1.2 },
  grid_light:   { rx: 14, glow: false, multi: false, palette: ['#1a1a1a', '#525252', '#262626', '#404040'], border: '#e2e8f0', borderW: 1.2 },
  gradient_mesh:{ rx: 20, glow: true,  multi: false, palette: ['#a855f7'] },
  gradient_geo: { rx: 16, glow: false, multi: false, palette: ['#6d28d9'], border: '#ece8f5', borderW: 1.2 },
  gradient_aurora:{ rx: 20, glow: false, multi: false, palette: ['#6d28d9'], border: '#eee9f3', borderW: 1.2 },
  sketch_notes: { rx: 14, glow: false, multi: true,  palette: ['#2563eb', '#16a34a', '#dc2626', '#d97706', '#7c3aed'] },
};

const MARKERS = THEME_STYLE.sketch_notes.palette;

function palette(themeKey) {
  const p = PALETTES[themeKey] || PALETTES.dark_tech;
  if (themeKey === 'sketch_notes') {
    return { ...p, title: '#1f2937', body: '#374151', muted: '#6b7280',
      card: '#ffffff', cardStroke: 'rgba(31,41,55,0.18)',
      ink: '#1f2937', inkText: '#1f2937', onAccent: '#ffffff' };
  }
  return p.dark
    ? { ...p, title: '#f8fafc', body: '#cbd5e1', muted: '#94a3b8',
        card: 'rgba(255,255,255,0.045)', cardStroke: 'rgba(255,255,255,0.12)',
        ink: 'rgba(255,255,255,0.07)', inkText: '#f8fafc', onAccent: '#0b1220' }
    : { ...p, title: '#0f172a', body: '#475569', muted: '#64748b',
        card: '#ffffff', cardStroke: 'rgba(15,23,42,0.09)',
        ink: '#0f172a', inkText: '#f8fafc', onAccent: '#ffffff' };
}

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function wrap(text, maxChars, maxLines = 2) {
  const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  const all = [];
  let line = '';
  for (const w of words) {
    const cand = line ? line + ' ' + w : w;
    if (cand.length <= maxChars) line = cand;
    else { if (line) all.push(line); line = w; }
  }
  if (line) all.push(line);
  if (all.length <= maxLines) return all;
  const kept = all.slice(0, maxLines);
  let last = kept[maxLines - 1];
  if (last.length > maxChars - 1) last = last.slice(0, maxChars - 1);
  kept[maxLines - 1] = last.replace(/\s*\S*$/, '') + '…';
  return kept;
}

const tspans = (lines, x, dy = '1.25em') =>
  lines.map((l, i) => `<tspan x="${x}"${i ? ` dy="${dy}"` : ''}>${esc(l)}</tspan>`).join('');

const ICONS = {
  user: '<circle cx="20" cy="14" r="7"/><path d="M7 34c0-7 6-11 13-11s13 4 13 11"/>',
  server: '<rect x="6" y="8" width="28" height="10" rx="2"/><rect x="6" y="22" width="28" height="10" rx="2"/><circle cx="12" cy="13" r="1.6"/><circle cx="12" cy="27" r="1.6"/>',
  database: '<ellipse cx="20" cy="10" rx="13" ry="5"/><path d="M7 10v20c0 2.8 5.8 5 13 5s13-2.2 13-5V10"/><path d="M7 20c0 2.8 5.8 5 13 5s13-2.2 13-5"/>',
  cloud: '<path d="M12 30a7 7 0 1 1 1.5-13.8A9 9 0 0 1 31 18a6 6 0 0 1-1 12H12z"/>',
  clock: '<circle cx="20" cy="20" r="14"/><path d="M20 11v9l6 4"/>',
  lock: '<rect x="9" y="18" width="22" height="15" rx="3"/><path d="M14 18v-4a6 6 0 0 1 12 0v4"/>',
  bolt: '<path d="M22 5 9 23h9l-2 12 14-19h-9z"/>',
  gear: '<circle cx="20" cy="20" r="6"/><path d="M20 5v5M20 30v5M5 20h5M30 20h5M9 9l3.5 3.5M27.5 27.5 31 31M31 9l-3.5 3.5M12.5 27.5 9 31"/>',
  queue: '<rect x="7" y="10" width="6" height="20" rx="1.5"/><rect x="17" y="10" width="6" height="20" rx="1.5"/><rect x="27" y="10" width="6" height="20" rx="1.5"/>',
  graph: '<path d="M8 8v24h24"/><path d="M12 26l7-8 5 4 8-11"/>',
  check: '<circle cx="20" cy="20" r="14"/><path d="M13 20l5 5 9-10"/>',
  shield: '<path d="M20 5 7 10v9c0 8 6 13 13 16 7-3 13-8 13-16v-9z"/><path d="M14 20l4 4 8-9"/>',
  filter: '<path d="M6 9h28l-11 13v9l-6 3v-12z"/>',
  layers: '<path d="M20 6 5 14l15 8 15-8z"/><path d="M5 22l15 8 15-8"/>',
  network: '<circle cx="20" cy="9" r="4"/><circle cx="9" cy="30" r="4"/><circle cx="31" cy="30" r="4"/><path d="M18 12 11 27M22 12l7 15M13 30h14"/>',
  api: '<rect x="6" y="10" width="28" height="20" rx="3"/><path d="M14 17l-4 3 4 3M26 17l4 3-4 3M22 15l-4 10"/>',
  scale: '<path d="M20 6v28M9 12h22M9 12l-4 9h8zM31 12l-4 9h8z"/>',
  alert: '<path d="M20 6 4 33h32z"/><path d="M20 16v8M20 28v.5"/>',
  rocket: '<path d="M20 5c6 4 9 10 9 17l-9 5-9-5c0-7 3-13 9-17z"/><circle cx="20" cy="17" r="3.5"/><path d="M14 28l-4 6M26 28l4 6"/>',
};
const ICON_ALIASES = { client: 'user', cache: 'database', store: 'database', redis: 'database', kafka: 'queue', broker: 'queue', limiter: 'filter', ratelimit: 'filter', timer: 'clock', security: 'lock', auth: 'lock', performance: 'graph', metric: 'graph', throughput: 'graph', resource: 'server', compute: 'server', flow: 'network', distributed: 'network', token: 'check', window: 'layers', buffer: 'queue', latency: 'clock', error: 'alert', monitor: 'graph', deploy: 'rocket', producer: 'rocket', consumer: 'user', signal: 'bolt', throttle: 'filter' };

function iconSvg(name, x, y, size, color, rough) {
  const key = String(name || '').toLowerCase().replace(/[^a-z]/g, '');
  const body = ICONS[key] || ICONS[ICON_ALIASES[key]] || ICONS.bolt;
  const k = size / 40;
  const sw = Math.max(2, (rough ? 3 : 2.6) / k);
  return `<g transform="translate(${x} ${y}) scale(${k})" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${rough ? ' filter="url(#rough)"' : ''}>${body}</g>`;
}

function sparkle(cx, cy, r, color) {
  return `<path d="M${cx} ${cy - r}L${cx + r * 0.32} ${cy - r * 0.32}L${cx + r} ${cy}L${cx + r * 0.32} ${cy + r * 0.32}L${cx} ${cy + r}L${cx - r * 0.32} ${cy + r * 0.32}L${cx - r} ${cy}L${cx - r * 0.32} ${cy - r * 0.32}Z" fill="${color}" opacity="0.55" filter="url(#rough)"/>`;
}

// Black-and-white technical-grid background defs (grid_light theme): a fine line
// grid + "+" tick marks at major intersections, a radial luminance mask so the
// grid is crisp in the CENTER and fades to nothing at the borders, and a soft
// dark vignette from the center for depth.
function gridDefs(W, H) {
  return (
    `<pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#dadde3" stroke-width="1.2"/></pattern>` +
    `<pattern id="plus" width="96" height="96" patternUnits="userSpaceOnUse"><path d="M48 41V55M41 48H55" fill="none" stroke="#b7bcc6" stroke-width="1.8" stroke-linecap="round"/></pattern>` +
    `<radialGradient id="gfade" cx="50%" cy="40%" r="62%"><stop offset="0" stop-color="#ffffff" stop-opacity="1"/><stop offset="0.6" stop-color="#ffffff" stop-opacity="0.5"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>` +
    `<mask id="gmask"><rect width="${W}" height="${H}" fill="url(#gfade)"/></mask>` +
    `<radialGradient id="gctr" cx="50%" cy="38%" r="60%"><stop offset="0" stop-color="#1a1a1a" stop-opacity="0.05"/><stop offset="1" stop-color="#1a1a1a" stop-opacity="0"/></radialGradient>`
  );
}

// Gradient-theme defs. PERF: the dark "mesh" aurora uses radial-gradient soft
// circles (opaque center → transparent edge) instead of a big feGaussianBlur on
// large circles — same glow, ~20-30x cheaper to rasterize (no blur filter).
function gradientDefs(G, mesh) {
  if (!mesh) {
    return `<radialGradient id="gradR" cx="84%" cy="8%" r="95%"><stop offset="0" stop-color="${G.stops[0]}"/><stop offset="0.45" stop-color="${G.stops[1]}"/><stop offset="0.82" stop-color="${G.stops[2]}" stop-opacity="0.35"/><stop offset="1" stop-color="${G.stops[2]}" stop-opacity="0"/></radialGradient>`;
  }
  const soft = (id, c) =>
    `<radialGradient id="${id}" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="${c}" stop-opacity="0.92"/><stop offset="0.42" stop-color="${c}" stop-opacity="0.4"/><stop offset="0.72" stop-color="${c}" stop-opacity="0.12"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
  return (
    soft('gb0', G.stops[0]) + soft('gb1', G.stops[1]) + soft('gb2', G.stops[2]) +
    `<radialGradient id="igscrim" cx="50%" cy="46%" r="64%"><stop offset="0" stop-color="#07070e" stop-opacity="0.62"/><stop offset="0.6" stop-color="#07070e" stop-opacity="0.3"/><stop offset="1" stop-color="#07070e" stop-opacity="0"/></radialGradient>` +
    `<pattern id="gdot" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="1.3" cy="1.3" r="1.3" fill="#ffffff" opacity="0.045"/></pattern>`
  );
}

// gradient_mesh ("Glow Gradient" theme) background: near-black canvas + vivid
// corner glows (radial-glow circles) + a dot texture, then a soft radial CENTER
// scrim that grounds the hero text/cards. Radii cover the old blur's spread.
function gradientMeshBg(W, H, G) {
  const blob = (cx, cy, r, id, o) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id})" opacity="${o}"/>`;
  return (
    `<rect width="${W}" height="${H}" fill="#08080f"/>` +
    blob(W * 0.12, H * 0.07, 620, 'gb0', 0.62) +
    blob(W * 0.9, H * 0.12, 660, 'gb1', 0.64) +
    blob(W * 0.88, H * 0.92, 660, 'gb2', 0.56) +
    blob(W * 0.1, H * 0.9, 620, 'gb1', 0.5) +
    `<rect width="${W}" height="${H}" fill="url(#gdot)"/>` +
    `<rect width="${W}" height="${H}" fill="url(#igscrim)"/>`
  );
}

// gradient_geo background: white canvas + a soft corner gradient wash + sharp
// geometric shapes (rings, triangle, dots) kept to the EDGES, never over text.
function gradientGeoBg(W, H, G) {
  const ring = (cx, cy, r, c, sw, o) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${c}" stroke-width="${sw}" opacity="${o}"/>`;
  const tri = (cx, cy, s, c, o) => `<path d="M${cx} ${cy - s}L${cx + s} ${cy + s * 0.85}L${cx - s} ${cy + s * 0.85}Z" fill="${c}" opacity="${o}"/>`;
  const dot = (cx, cy, r, c, o) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c}" opacity="${o}"/>`;
  return (
    `<rect width="${W}" height="${H}" fill="#ffffff"/>` +
    `<rect width="${W}" height="${H}" fill="url(#gradR)" opacity="0.16"/>` +
    ring(W - 60, 150, 130, G.stops[1], 16, 0.16) +
    ring(70, H - 280, 100, G.stops[0], 14, 0.14) +
    tri(W - 120, H - 180, 64, G.stops[2], 0.12) +
    tri(90, 250, 40, G.stops[1], 0.12) +
    dot(150, H - 130, 11, G.stops[0], 0.4) +
    dot(W - 70, H - 90, 9, G.stops[2], 0.4) +
    dot(W - 150, 70, 8, G.stops[1], 0.4)
  );
}

// gradient_aurora slot = a TRUE MESH GRADIENT (the on-screen "Mesh Gradient"
// theme). A real mesh gradient is a smooth, full-canvas blend of several color
// control points. Place large flat-filled control discs (4 corners + 2 edge mids
// + center) so every region of the canvas is owned by some color, then unify the
// whole group under ONE heavy feGaussianBlur so the colors melt into a seamless,
// band-free mesh. The blur is expensive but runs on a render worker thread, so
// it never blocks the request loop — precision over speed for this theme.
function gradientAuroraDefs(G) {
  // userSpaceOnUse + a FIXED user-space region (never objectBoundingBox): the
  // control discs sit partly off-canvas, and an objectBoundingBox region makes
  // resvg compute a degenerate bbox and panic (geom.rs unwrap on None). The wide
  // region also gives the large-stdDeviation blur room to spread past the edges.
  return (
    `<filter id="gmesh" filterUnits="userSpaceOnUse" x="-700" y="-700" width="2700" height="2900" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="100"/></filter>` +
    // White veil pastelizes the whole field + keeps the central content zones
    // (text + cards) crisp; the mesh still shows as a soft pastel field at the
    // edges and corners.
    `<radialGradient id="gmveil" cx="50%" cy="48%" r="60%"><stop offset="0" stop-color="#ffffff" stop-opacity="0.86"/><stop offset="0.5" stop-color="#ffffff" stop-opacity="0.5"/><stop offset="1" stop-color="#ffffff" stop-opacity="0.14"/></radialGradient>`
  );
}

// gradient_aurora background = the full-canvas mesh. 6 fixed control discs cover
// every region (no white gaps); the group feGaussianBlur melts them into a
// seamless blend. A flat white veil pastelizes the field and a radial center
// veil keeps the central text/cards crisp while the mesh frames the edges.
function gradientAuroraBg(W, H, G) {
  const disc = (fx, fy, r, c, o) =>
    `<circle cx="${(W * fx).toFixed(1)}" cy="${(H * fy).toFixed(1)}" r="${r}" fill="${c}" opacity="${o}"/>`;
  const mesh =
    disc(0.04, 0.02, 640, G.stops[0], 0.9) + // top-left
    disc(1.0, 0.03, 640, G.stops[2], 0.9) +  // top-right
    disc(0.98, 0.5, 600, G.stops[1], 0.8) +  // mid-right
    disc(0.92, 1.0, 660, G.stops[0], 0.86) + // bottom-right
    disc(0.04, 1.0, 660, G.stops[1], 0.86) + // bottom-left
    disc(0.5, 0.5, 640, G.stops[2], 0.66);   // center bind
  return (
    `<rect width="${W}" height="${H}" fill="#ffffff"/>` +
    `<g filter="url(#gmesh)">${mesh}</g>` +
    `<rect width="${W}" height="${H}" fill="#ffffff" opacity="0.38"/>` + // global pastelize
    `<rect width="${W}" height="${H}" fill="url(#gmveil)"/>`
  );
}

function buildInfographicSvg(content, themeKey = 'dark_tech', gradientPreset = 'indigo') {
  const c = content || {};
  const sketch = themeKey === 'sketch_notes';
  const grid = themeKey === 'grid_light';
  const gradientMesh = themeKey === 'gradient_mesh';
  const gradientGeo = themeKey === 'gradient_geo';
  const gradientAurora = themeKey === 'gradient_aurora';
  const gradientTheme = gradientMesh || gradientGeo || gradientAurora;
  const G = resolveGradient(gradientPreset);

  let p = palette(themeKey);
  // Gradient themes derive their accent from the chosen preset.
  if (gradientTheme) {
    p = { ...p, accent: gradientMesh ? G.onDark : G.onLight, accent2: gradientMesh ? G.stops[2] : G.stops[0] };
  }
  const st = THEME_STYLE[themeKey] || THEME_STYLE.dark_tech;
  const W = 1200, H = 1500, PAD = 64, innerW = W - PAD * 2;
  const FONT = 'Arial, Helvetica, sans-serif';

  const flow = (Array.isArray(c.flow) ? c.flow : []).filter((f) => f && f.label).slice(0, 4);
  const cards = (Array.isArray(c.cards) && c.cards.length ? c.cards
                : Array.isArray(c.points) ? c.points : [])
                .filter((x) => x && (x.title || x.label)).slice(0, 4);
  const pills = (Array.isArray(c.pills) ? c.pills : []).slice(0, 6);
  const keyIdea = (c.keyIdea || '').trim();
  const brand = (c.brandHandle || '').trim();

  const accentFor = (i) => (st.multi ? st.palette[i % st.palette.length] : p.accent);

  const ROT = [-1.4, 1.1, -1.0, 1.3, -0.8];
  let panelIdx = 0;

  function panel(x, y, w, h, accent, highlight) {
    if (sketch) {
      const rot = ROT[panelIdx++ % ROT.length];
      const cx = x + w / 2, cy = y + h / 2;
      const col = accent || p.accent;
      return {
        open:
          `<g transform="rotate(${rot} ${cx} ${cy})">` +
          `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="#ffffff" filter="url(#sh)"/>` +
          `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" fill="none" stroke="${col}" stroke-width="2.6" filter="url(#rough)"/>` +
          `<rect x="${x + 3}" y="${y + 4}" width="${w - 6}" height="${h - 8}" rx="12" fill="none" stroke="${col}" stroke-width="1.2" opacity="0.45" filter="url(#rough)"/>`,
        close: '</g>',
      };
    }
    const fill = highlight ? `${accent}` : p.card;
    const fillOpacity = highlight ? (p.dark ? '0.16' : '0.10') : '1';
    const stroke = highlight ? accent : (st.border || p.cardStroke);
    const sw = highlight ? 2.4 : (st.borderW || 1.5);
    return {
      open:
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${st.rx}" fill="${highlight ? fill : p.card}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${sw}" filter="url(#sh)"/>`,
      close: '',
    };
  }

  // Icon with optional glow halo (dark themes) — draws a blurred accent disc behind.
  function iconWithGlow(name, cx, cy, size, color) {
    const halo = st.glow ? `<circle cx="${cx}" cy="${cy}" r="${size * 0.62}" fill="${color}" opacity="0.5" filter="url(#glow)"/>` : '';
    return halo + iconSvg(name, cx - size / 2, cy - size / 2, size, color, sketch);
  }

  function sectionHeader(x, y, text, color) {
    const t = String(text).toUpperCase();
    const labelW = t.length * 12.5 + 14;
    return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="19" font-weight="700" letter-spacing="2" fill="${color}">${esc(t)}</text>` +
      `<line x1="${x + labelW}" y1="${y - 6}" x2="${W - PAD}" y2="${y - 6}" stroke="${color}" stroke-width="1.4" opacity="0.28"/>`;
  }

  const out = [];

  out.push(
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${p.bg}"/><stop offset="0.55" stop-color="${p.bg2}"/><stop offset="1" stop-color="${p.bg}"/></linearGradient>` +
    `<filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="5" stdDeviation="${sketch ? 6 : 12}" flood-color="#000000" flood-opacity="${sketch ? 0.16 : p.dark ? 0.4 : 0.1}"/></filter>` +
    `<filter id="glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="9"/></filter>` +
    (sketch ? `<filter id="rough" x="-6%" y="-6%" width="112%" height="112%"><feTurbulence type="turbulence" baseFrequency="0.013" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="3" xChannelSelector="R" yChannelSelector="G"/></filter>` : '') +
    (grid ? gridDefs(W, H) : '') +
    (gradientAurora ? gradientAuroraDefs(G) : gradientTheme ? gradientDefs(G, gradientMesh) : '') +
    `</defs>`
  );
  out.push(`<rect width="${W}" height="${H}" fill="url(#bg)"/>`);

  if (sketch) {
    for (let ly = 150; ly < H - 120; ly += 132)
      out.push(`<line x1="40" y1="${ly}" x2="${W - 40}" y2="${ly}" stroke="#e7e2d2" stroke-width="1" opacity="0.6"/>`);
    out.push(`<line x1="96" y1="40" x2="96" y2="${H - 40}" stroke="#f0c9c0" stroke-width="1.5" opacity="0.5"/>`);
    out.push(sparkle(W - 120, 150, 13, MARKERS[2]) + sparkle(150, 470, 10, MARKERS[1]) +
             sparkle(W - 90, 700, 11, MARKERS[3]) + sparkle(120, 980, 9, MARKERS[4]) +
             sparkle(W - 140, 1080, 12, MARKERS[0]));
  } else if (grid) {
    // Line grid + "+" intersection ticks, both crisp in the center and fading to
    // nothing at the borders (luminance mask), over a soft dark center vignette.
    out.push(`<rect width="${W}" height="${H}" fill="url(#grid)" mask="url(#gmask)"/>`);
    out.push(`<rect width="${W}" height="${H}" fill="url(#plus)" mask="url(#gmask)"/>`);
    out.push(`<rect width="${W}" height="${H}" fill="url(#gctr)"/>`);
  } else if (gradientTheme) {
    out.push(gradientAurora ? gradientAuroraBg(W, H, G) : gradientMesh ? gradientMeshBg(W, H, G) : gradientGeoBg(W, H, G));
  } else {
    out.push(`<circle cx="${W - 90}" cy="180" r="230" fill="${p.accent}" opacity="0.06"/>`);
    out.push(`<circle cx="70" cy="${H - 320}" r="190" fill="${p.accent2}" opacity="0.06"/>`);
  }

  let y = PAD + 36;

  // ---- brand chip ----
  if (brand) {
    const t = brand.slice(0, 24);
    const cw = t.length * 10 + 30, cx = W - PAD - cw;
    if (sketch) {
      out.push(
        `<g transform="rotate(2 ${cx + cw / 2} ${PAD + 23})"><rect x="${cx}" y="${PAD + 6}" width="${cw}" height="34" rx="17" fill="none" stroke="${p.ink}" stroke-width="2.2" filter="url(#rough)"/>` +
        `<text x="${cx + cw / 2}" y="${PAD + 28}" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="700" fill="${p.ink}">${esc(t)}</text></g>`
      );
    } else {
      out.push(
        `<rect x="${cx}" y="${PAD + 6}" width="${cw}" height="34" rx="17" fill="${p.ink}"/>` +
        `<text x="${cx + cw / 2}" y="${PAD + 28}" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="700" fill="${p.inkText}">${esc(t)}</text>`
      );
    }
  }

  // ---- header ----
  out.push(`<text x="${PAD}" y="${y}" font-family="${FONT}" font-size="22" font-weight="700" letter-spacing="3" fill="${p.accent}">${esc((c.eyebrow || 'INSIGHT').toUpperCase())}</text>`);
  y += 26;
  const titleLines = wrap(c.title || 'Untitled', 18, 2);
  if (sketch) {
    titleLines.forEach((ln, i) => {
      const w = Math.min(ln.length * 40 + 24, innerW);
      out.push(`<rect x="${PAD - 6}" y="${y + 14 + i * 75}" width="${w}" height="56" rx="8" fill="${p.accent}" opacity="0.22" filter="url(#rough)"/>`);
    });
  }
  out.push(`<text x="${PAD}" y="${y + 58}" font-family="${FONT}" font-size="72" font-weight="800" fill="${p.title}">${tspans(titleLines, PAD, '1.04em')}</text>`);
  y += 58 + (titleLines.length - 1) * 75 + 26;
  const subLines = wrap(c.subtitle || '', 62, 2);
  if (subLines.length) {
    out.push(`<text x="${PAD}" y="${y + 22}" font-family="${FONT}" font-size="26" font-weight="400" fill="${p.body}">${tspans(subLines, PAD, '1.3em')}</text>`);
    y += 22 + (subLines.length - 1) * 34 + 30;
  } else y += 16;

  // ---- key idea band ----
  if (keyIdea) {
    const lines = wrap(keyIdea, 58, 2);
    const bandH = 36 + lines.length * 32 + 14;
    if (sketch) {
      out.push(
        `<rect x="${PAD}" y="${y}" width="${innerW}" height="${bandH}" rx="14" fill="${p.accent}" opacity="0.12" filter="url(#rough)"/>` +
        `<rect x="${PAD}" y="${y}" width="${innerW}" height="${bandH}" rx="14" fill="none" stroke="${p.accent}" stroke-width="2.4" filter="url(#rough)"/>` +
        `<text x="${PAD + 28}" y="${y + 28}" font-family="${FONT}" font-size="15" font-weight="700" letter-spacing="2" fill="${p.accent}">KEY IDEA</text>` +
        `<text x="${PAD + 28}" y="${y + 56}" font-family="${FONT}" font-size="24" font-weight="700" fill="${p.ink}">${tspans(lines, PAD + 28, '1.3em')}</text>`
      );
    } else {
      out.push(
        `<rect x="${PAD}" y="${y}" width="${innerW}" height="${bandH}" rx="${Math.min(st.rx, 14)}" fill="${p.ink}"/>` +
        `<rect x="${PAD}" y="${y}" width="7" height="${bandH}" rx="3.5" fill="${p.accent}"/>` +
        `<text x="${PAD + 30}" y="${y + 28}" font-family="${FONT}" font-size="15" font-weight="700" letter-spacing="2" fill="${p.accent}">KEY IDEA</text>` +
        `<text x="${PAD + 30}" y="${y + 56}" font-family="${FONT}" font-size="24" font-weight="700" fill="${p.inkText}">${tspans(lines, PAD + 30, '1.3em')}</text>`
      );
    }
    y += bandH + 30;
  }

  // ---- flow diagram (labeled arrows + highlighted pivotal stage) ----
  if (flow.length >= 2) {
    out.push(sectionHeader(PAD, y, c.flowTitle || 'How it works', p.muted));
    y += 24;
    const n = flow.length, arrowGap = 46;
    const boxW = Math.floor((innerW - arrowGap * (n - 1)) / n);
    const boxH = 132;
    // pick the pivotal stage: model-flagged (key:true) else the middle one.
    let keyIdx = flow.findIndex((f) => f.key);
    if (keyIdx < 0) keyIdx = Math.floor(n / 2);
    flow.forEach((f, i) => {
      const bx = PAD + i * (boxW + arrowGap);
      const col = sketch ? st.palette[i % st.palette.length] : (i === keyIdx ? p.accent : (st.multi ? accentFor(i) : p.accent));
      const hl = !sketch && i === keyIdx;
      const pr = panel(bx, y, boxW, boxH, col, hl);
      out.push(
        pr.open +
        iconWithGlow(f.icon, bx + boxW / 2, y + 43, 42, col) +
        `<text x="${bx + boxW / 2}" y="${y + 100}" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="700" fill="${p.title}">${tspans(wrap(f.label, Math.floor(boxW / 9), 2), bx + boxW / 2, '1.2em')}</text>` +
        pr.close
      );
      if (i < n - 1) {
        const ax = bx + boxW + 8, ay = y + boxH / 2, ax2 = bx + boxW + arrowGap - 8;
        const acol = sketch ? p.ink : p.accent;
        if (sketch) {
          out.push(`<path d="M${ax} ${ay}q${(ax2 - ax) / 2} -7 ${ax2 - ax} 0" fill="none" stroke="${acol}" stroke-width="2.6" stroke-linecap="round" filter="url(#rough)"/><path d="M${ax2 - 9} ${ay - 6}L${ax2} ${ay}L${ax2 - 9} ${ay + 6}" fill="none" stroke="${acol}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" filter="url(#rough)"/>`);
        } else {
          out.push(`<path d="M${ax} ${ay}H${ax2}" stroke="${acol}" stroke-width="3" stroke-linecap="round"/><path d="M${ax2 - 9} ${ay - 6}L${ax2} ${ay}L${ax2 - 9} ${ay + 6}" fill="none" stroke="${acol}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
        }
        // optional arrow label (e.g. "request", "read")
        const edge = (f.edge || '').toString().slice(0, 12);
        if (edge) out.push(`<text x="${(ax + ax2) / 2}" y="${ay - 14}" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="600" fill="${p.muted}">${esc(edge)}</text>`);
      }
    });
    y += boxH + 30;
  }

  // ---- card grid (2 columns) ----
  if (cards.length) {
    out.push(sectionHeader(PAD, y, c.cardsTitle || 'Key approaches', p.muted));
    y += 22;
    const cols = cards.length === 1 ? 1 : 2;
    const rows = Math.ceil(cards.length / cols);
    const colGap = 20, rowGap = sketch ? 24 : 18;
    const cardW = Math.floor((innerW - colGap * (cols - 1)) / cols);
    const footerH = 96, pillsH = pills.length ? 78 : 0;
    const gridBottom = H - PAD - footerH - pillsH - (pills.length ? 26 : 0);
    const cardH = Math.max(120, Math.min(168, Math.floor((gridBottom - y - rowGap * (rows - 1)) / rows)));
    const descChars = Math.floor((cardW - 100) / (18 * 0.52));

    cards.forEach((cd, i) => {
      const cx = PAD + (i % cols) * (cardW + colGap);
      const cy = y + Math.floor(i / cols) * (cardH + rowGap);
      const title = cd.title || cd.label || '';
      const col = sketch ? st.palette[(i + 1) % st.palette.length] : accentFor(i);
      const pr = panel(cx, cy, cardW, cardH, col);
      const tileX = cx + 24, tileY = cy + 24;
      const iconTile = sketch
        ? `<rect x="${tileX}" y="${tileY}" width="52" height="52" rx="13" fill="${col}" opacity="0.14" filter="url(#rough)"/>`
        : (st.glow
            ? `<circle cx="${tileX + 26}" cy="${tileY + 26}" r="30" fill="${col}" opacity="0.4" filter="url(#glow)"/><rect x="${tileX}" y="${tileY}" width="52" height="52" rx="13" fill="${col}" opacity="0.16"/>`
            : `<rect x="${tileX}" y="${tileY}" width="52" height="52" rx="13" fill="${col}" opacity="0.14"/>`);
      const titleHi = sketch
        ? `<rect x="${cx + 88}" y="${cy + 30}" width="${Math.min(title.length * 14 + 12, cardW - 100)}" height="30" rx="6" fill="${col}" opacity="0.18" filter="url(#rough)"/>`
        : '';
      out.push(
        pr.open +
        iconTile +
        iconSvg(cd.icon, tileX + 12, tileY + 12, 28, col, sketch) +
        titleHi +
        `<text x="${cx + 92}" y="${cy + 52}" font-family="${FONT}" font-size="23" font-weight="800" fill="${p.title}">${tspans(wrap(title, Math.floor((cardW - 110) / (23 * 0.55)), 1), cx + 92)}</text>` +
        `<text x="${cx + 24}" y="${cy + 100}" font-family="${FONT}" font-size="18" font-weight="400" fill="${p.body}">${tspans(wrap(cd.desc || '', descChars, 2), cx + 24, '1.3em')}</text>` +
        pr.close
      );
    });
    y += rows * cardH + (rows - 1) * rowGap + 28;
  }

  // ---- pills ----
  if (pills.length) {
    const py = Math.min(y, H - PAD - 96 - 26 - 40);
    let px = PAD;
    pills.forEach((label, i) => {
      const t = String(label).replace(/^#/, '').slice(0, 16);
      const w = t.length * 11 + 34;
      if (px + w > W - PAD) return;
      const col = accentFor(i);
      if (sketch) {
        out.push(
          `<rect x="${px}" y="${py}" width="${w}" height="42" rx="21" fill="${col}" opacity="0.12" filter="url(#rough)"/>` +
          `<rect x="${px}" y="${py}" width="${w}" height="42" rx="21" fill="none" stroke="${col}" stroke-width="2" filter="url(#rough)"/>` +
          `<text x="${px + w / 2}" y="${py + 28}" text-anchor="middle" font-family="${FONT}" font-size="17" font-weight="700" fill="${col}">${esc(t)}</text>`
        );
      } else {
        out.push(
          `<rect x="${px}" y="${py}" width="${w}" height="42" rx="21" fill="${col}" opacity="0.14"/>` +
          `<text x="${px + w / 2}" y="${py + 28}" text-anchor="middle" font-family="${FONT}" font-size="17" font-weight="600" fill="${col}">${esc(t)}</text>`
        );
      }
      px += w + 12;
    });
  }

  // ---- footer takeaway ----
  const footerH = 96, fy = H - PAD - footerH + 6;
  const ftLines = wrap(c.takeaway || '', 60, 2);
  if (sketch) {
    out.push(
      `<rect x="${PAD}" y="${fy}" width="${innerW}" height="${footerH}" rx="14" fill="${p.accent}" filter="url(#rough)"/>` +
      `<rect x="${PAD}" y="${fy}" width="${innerW}" height="${footerH}" rx="14" fill="none" stroke="${p.accent2}" stroke-width="2.4" filter="url(#rough)"/>` +
      `<text x="${PAD + 30}" y="${fy + footerH / 2 + 8}" font-family="${FONT}" font-size="23" font-weight="700" fill="#ffffff">${tspans(ftLines, PAD + 30, '1.25em')}</text>`
    );
  } else {
    out.push(
      `<rect x="${PAD}" y="${fy}" width="${innerW}" height="${footerH}" rx="${Math.min(st.rx, 14)}" fill="${p.accent}"/>` +
      `<text x="${PAD + 30}" y="${fy + footerH / 2 + 8}" font-family="${FONT}" font-size="23" font-weight="700" fill="${p.onAccent}">${tspans(ftLines, PAD + 30, '1.25em')}</text>`
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}

module.exports = { buildInfographicSvg, PALETTES, iconSvg, ICONS, esc, wrap, tspans };
