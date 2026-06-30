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
const { resolveFonts } = require('../constants/fonts');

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
  // Dev Poster — clean white developer cheat-sheet (matches the JWT / Web3
  // reference posters): white body, navy headings, multi-color section accents.
  dev_poster:   { dark: false, bg: '#ffffff', bg2: '#f4f6fb', accent: '#4f46e5', accent2: '#ec4899' },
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
  dev_poster:   { rx: 14, glow: false, multi: true,  palette: ['#4f46e5', '#ec4899', '#10b981', '#8b5cf6'], border: '#e6e8f0', borderW: 1.3 },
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

// Unicode "math sans-serif bold" glyphs are injected for LinkedIn-feed emphasis
// (see toBoldUnicode in agent.service). They have no Arial face, so resvg falls
// back to a serif for them — a heading that mixes them with plain ASCII renders
// half bold-sans, half serif. Map them back to ASCII so the SVG font-weight is
// the ONLY thing styling weight, and every glyph renders in the same face.
// Hole-free Mathematical-Alphanumeric blocks (bold / sans / sans-bold / sans-
// italic / sans-bold-italic / monospace). Each entry: [start, span, asciiBase].
// Serif-italic / script / fraktur / double-struck have BMP holes, so they are
// skipped rather than risk a wrong mapping.
const STYLED_BLOCKS = [
  [0x1d400, 26, 65], [0x1d41a, 26, 97], [0x1d7ce, 10, 48], // bold A-Z a-z 0-9
  [0x1d5a0, 26, 65], [0x1d5ba, 26, 97], [0x1d7e2, 10, 48], // sans
  [0x1d5d4, 26, 65], [0x1d5ee, 26, 97], [0x1d7ec, 10, 48], // sans bold (toBoldUnicode)
  [0x1d608, 26, 65], [0x1d622, 26, 97],                     // sans italic
  [0x1d63c, 26, 65], [0x1d656, 26, 97],                     // sans bold italic
  [0x1d670, 26, 65], [0x1d68a, 26, 97], [0x1d7f6, 10, 48],  // monospace
];

function normalizeStyledUnicode(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    const cp = ch.codePointAt(0);
    let mapped = null;
    if (cp >= 0x1d400 && cp <= 0x1d7ff) {
      for (const [start, span, base] of STYLED_BLOCKS) {
        if (cp >= start && cp < start + span) { mapped = String.fromCharCode(base + (cp - start)); break; }
      }
    }
    out += mapped ?? ch;
  }
  return out;
}

// Map typographic specials the LLM emits to glyphs the bundled latin fonts
// actually contain, then drop anything still outside that safe set. The bundled
// subsets (Inter/Poppins/Space Grotesk/Lora/…) lack many General-Punctuation /
// Symbol / Arrow / emoji glyphs, so an en-dash, a non-breaking/thin space, a
// curly quote, "→" or an emoji would otherwise rasterize as a tofu box (□/▯).
// This guarantees ZERO missing-glyph boxes across all five font presets — pure
// string ops, no extra fonts, so it adds no weight.
function sanitizeRenderText(s) {
  // Codepoint-based so the source stays pure ASCII (no fragile escapes). Maps
  // typographic specials the LLM emits to glyphs the bundled latin subsets
  // actually contain, then drops anything still outside that safe set, so no
  // missing glyph can ever rasterize as a tofu box across the five presets.
  let out = "";
  for (const ch of String(s ?? '')) {
    const cp = ch.codePointAt(0);
    if (cp === 9 || cp === 10 || cp === 13) { out += ch; continue; } // tab/newline/cr
    if ((cp >= 0x2010 && cp <= 0x2015) || cp === 0x2212 || cp === 0x2043 || cp === 0x2E3A || cp === 0x2E3B) { out += "-"; continue; } // dashes/minus
    if (cp === 0x00A0 || cp === 0x1680 || (cp >= 0x2000 && cp <= 0x200A) || cp === 0x202F || cp === 0x205F || cp === 0x3000) { out += " "; continue; } // exotic spaces
    if ((cp >= 0x200B && cp <= 0x200D) || cp === 0x2060 || cp === 0xFEFF) { continue; } // zero-width/joiners/BOM
    if (cp === 0x2018 || cp === 0x2019 || cp === 0x201A || cp === 0x201B || cp === 0x2032 || cp === 0x2035) { out += String.fromCharCode(39); continue; } // curly single quotes
    if (cp === 0x201C || cp === 0x201D || cp === 0x201E || cp === 0x201F || cp === 0x2033 || cp === 0x2036) { out += String.fromCharCode(34); continue; } // curly double quotes
    if (cp === 0x2026) { out += "..."; continue; } // ellipsis
    if (cp === 0x2022 || cp === 0x2023 || cp === 0x2027 || cp === 0x25CF || cp === 0x25AA || cp === 0x00B7) { out += "-"; continue; } // bullets/mid-dots
    if (cp === 0x2192 || cp === 0x27A1 || cp === 0x2794 || cp === 0x21D2) { out += "->"; continue; } // right arrows
    if (cp === 0x2190 || cp === 0x21D0) { out += "<-"; continue; } // left arrows
    if (cp === 0x2713 || cp === 0x2714 || cp === 0x2705) { continue; } // check marks (drawn as shapes)
    if (cp === 0x2717 || cp === 0x2718 || cp === 0x274C) { out += "x"; continue; } // crosses
    if (cp < 0x20 || cp === 0x7F) { continue; } // other control chars
    if (cp <= 0x024F || cp === 0x20AC || cp === 0x2122) { out += ch; continue; } // ASCII + Latin-1/Ext-A/B + euro/tm
    // anything else (emoji, CJK, symbols, leftover arrows) is dropped
  }
  return out;
}

const esc = (s) =>
  sanitizeRenderText(normalizeStyledUnicode(s))
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Sanitize the text BETWEEN tags of an arbitrary SVG (e.g. a Claude freehand
// infographic whose <text> nodes don't pass through esc). Only element content
// can require a font glyph — path data / coords / colors live in attributes —
// so mapping inner runs guarantees no tofu glyph from the model's SVG either.
// Entities (&amp; etc.) are ASCII and pass through untouched.
function sanitizeSvgTextNodes(svg) {
  return String(svg).replace(/>([^<]+)</g, (_, inner) => '>' + sanitizeRenderText(inner) + '<');
}

// Strip markdown emphasis markers the LLM leaves in content JSON. Without this,
// some headings/labels render a literal "**X**" while others render "X" — which
// looks like inconsistent bolding across the infographic's boxes.
function cleanInline(s) {
  return String(s ?? '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(?<!\w)\*(?!\s)(.+?)(?<!\s)\*(?!\w)/g, '$1')
    .replace(/(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*|__|`/g, '');
}

// Recursively clean all string fields of the LLM content object before render.
function sanitizeContent(v) {
  if (typeof v === 'string') return cleanInline(v);
  if (Array.isArray(v)) return v.map(sanitizeContent);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v)) out[k] = sanitizeContent(v[k]);
    return out;
  }
  return v;
}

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
  // Monochrome mesh: every control disc uses the chosen primary color (G.stops[0])
  // so the field reads as ONE hue — matches the carousel's single-color mesh.
  const a = G.stops[0];
  const mesh =
    disc(0.04, 0.02, 640, a, 0.9) + // top-left
    disc(1.0, 0.03, 640, a, 0.9) +  // top-right
    disc(0.98, 0.5, 600, a, 0.8) +  // mid-right
    disc(0.92, 1.0, 660, a, 0.86) + // bottom-right
    disc(0.04, 1.0, 660, a, 0.86) + // bottom-left
    disc(0.5, 0.5, 640, a, 0.66);   // center bind
  return (
    `<rect width="${W}" height="${H}" fill="#ffffff"/>` +
    `<g filter="url(#gmesh)">${mesh}</g>` +
    `<rect width="${W}" height="${H}" fill="#ffffff" opacity="0.38"/>` + // global pastelize
    `<rect width="${W}" height="${H}" fill="url(#gmveil)"/>`
  );
}

// ---------------------------------------------------------------------------
// DEV POSTER — a DENSE, multi-zone developer cheat-sheet poster (modelled on the
// reference posters linkb/docs/first.jpeg + second.jpeg). Unlike the generic
// buildInfographicSvg (5 fixed zones), this draws the rich structures those
// posters use: a navy masthead, an intro + STRUCTURE zone with colored header
// pills and monospace CODE blocks, a two-panel COMPARISON (pros/cons), a
// horizontal FLOW strip, a TABLE + CHECKLIST row, and a navy footer callout.
// Every section is OPTIONAL with graceful fallback, and the canvas HEIGHT grows
// to fit the content (no truncation, no overlap — y advances section by section).
// ---------------------------------------------------------------------------
function buildDevPosterSvg(c, fonts) {
  const W = 1200, PAD = 56, innerW = W - PAD * 2;
  fonts = fonts || resolveFonts();
  const FONT = fonts.body;      // body / descriptions / table cells
  const HFONT = fonts.heading;  // titles / labels / numbers
  const MONO = fonts.mono;      // code blocks
  const NAVY = '#0f1734', BODY = '#475569', MUTED = '#64748b', LINE = '#e6e8f0', BG2 = '#f6f7fb';
  const PAL = ['#4f46e5', '#ec4899', '#10b981', '#8b5cf6']; // indigo / pink / green / violet
  const GREEN = '#10b981', RED = '#ef4444';
  const acc = (i) => PAL[i % PAL.length];
  const chars = (w, size) => Math.max(6, Math.floor(w / (size * 0.52))); // approx chars that fit width w
  const out = [];

  out.push(
    `<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="140%">` +
    `<feDropShadow dx="0" dy="4" stdDeviation="12" flood-color="#0f1734" flood-opacity="0.08"/></filter></defs>`
  );
  const BG_SLOT = out.length; out.push(''); // reserved: filled once H is known

  // colored UPPERCASE section label + connecting rule, optional number badge.
  const label = (top, text, color, x = PAD, w = innerW, num) => {
    const by = top + 18;
    let lx = x, badge = '';
    if (num != null) {
      badge = `<rect x="${x}" y="${by - 23}" width="30" height="30" rx="8" fill="${color}" opacity="0.16"/>` +
        `<text x="${x + 15}" y="${by}" text-anchor="middle" font-family="${HFONT}" font-size="18" font-weight="800" fill="${color}">${num}</text>`;
      lx = x + 42;
    }
    const t = String(text).toUpperCase();
    const lw = t.length * 11.5 + 14;
    out.push(badge +
      `<text x="${lx}" y="${by}" font-family="${HFONT}" font-size="18" font-weight="800" letter-spacing="2" fill="${color}">${esc(t)}</text>` +
      `<line x1="${Math.min(lx + lw, x + w - 8)}" y1="${by - 6}" x2="${x + w}" y2="${by - 6}" stroke="${color}" stroke-width="1.4" opacity="0.25"/>`);
    return 34; // height the label occupies
  };
  const tick = (x, y, col) => `<path d="M${x} ${y}l5 5l9 -11" fill="none" stroke="${col}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;
  const cross = (x, y, col) => `<path d="M${x} ${y - 5}l11 11M${x + 11} ${y - 5}l-11 11" stroke="${col}" stroke-width="2.6" stroke-linecap="round"/>`;

  // ---- masthead (navy full-bleed) ----
  let y;
  {
    const eye = (c.eyebrow || 'INSIGHT').toUpperCase().slice(0, 42);
    const titleStr = (c.title || 'Untitled').trim();
    const words = titleStr.split(/\s+/);
    const goldFirst = words.length > 1 && words[0].length <= 6; // color short leading acronym
    const tLines = wrap(titleStr, 26, 2);
    const mSub = wrap(c.subtitle || '', 74, 2);
    const tSize = 56, tlh = tSize * 1.05;
    const eyeY = 70, titleY = eyeY + 60;
    const titleBottom = titleY + (tLines.length - 1) * tlh;
    const subY = titleBottom + 46;
    const bandH = Math.max(150, mSub.length ? subY + (mSub.length - 1) * 32 + 34 : titleBottom + 40);
    const bsz = 64, bx = W - PAD - bsz, by = (bandH - bsz) / 2;
    out.push(`<rect x="0" y="0" width="${W}" height="${bandH}" fill="${NAVY}"/>`);
    out.push(`<rect x="${bx}" y="${by}" width="${bsz}" height="${bsz}" rx="16" fill="${PAL[0]}"/>`);
    out.push(iconSvg(c.badgeIcon || 'shield', bx + 18, by + 18, 28, '#ffffff', false));
    out.push(`<text x="${PAD}" y="${eyeY}" font-family="${HFONT}" font-size="20" font-weight="700" letter-spacing="3" fill="#a5b4fc">${esc(eye)}</text>`);
    let spans = '';
    tLines.forEach((ln, i) => {
      if (i === 0 && goldFirst && ln.startsWith(words[0])) {
        spans += `<tspan x="${PAD}" fill="#fbbf24">${esc(words[0])}</tspan><tspan fill="#ffffff">${esc(ln.slice(words[0].length))}</tspan>`;
      } else {
        spans += `<tspan x="${PAD}"${i ? ' dy="1.05em"' : ''} fill="#ffffff">${esc(ln)}</tspan>`;
      }
    });
    out.push(`<text x="${PAD}" y="${titleY}" font-family="${HFONT}" font-size="${tSize}" font-weight="800">${spans}</text>`);
    if (mSub.length) out.push(`<text x="${PAD}" y="${subY}" font-family="${FONT}" font-size="24" font-weight="400" fill="#b8c0e0">${tspans(mSub, PAD, '1.3em')}</text>`);
    y = bandH + 36;
  }

  // ---- intro (left) + structure with pills + code blocks (right) ----
  if (c.intro || c.structure) {
    const gap = 30, leftW = Math.round(innerW * 0.34), rightW = innerW - leftW - gap;
    const lx = PAD, rx = PAD + leftW + gap;
    let lH = 0, rH = 0;

    if (c.intro) {
      lH += label(y, c.intro.heading || 'Overview', PAL[0], lx, leftW);
      const body = wrap(c.intro.body || '', chars(leftW, 20), 14);
      out.push(`<text x="${lx}" y="${y + 34 + 22}" font-family="${FONT}" font-size="20" font-weight="400" fill="${BODY}">${tspans(body, lx, '1.5em')}</text>`);
      lH += 22 + body.length * 30;
    }

    if (c.structure) {
      let ry = y;
      ry += label(y, c.structure.heading || 'Structure', NAVY, rx, rightW);
      const parts = (Array.isArray(c.structure.parts) ? c.structure.parts : []).slice(0, 3);
      // pills row
      let px = rx; const pillY = ry + 6;
      parts.forEach((pt, i) => {
        const t = String(pt.name || pt.title || '').toUpperCase().slice(0, 16);
        const w = t.length * 10 + 26;
        if (px + w > rx + rightW) return;
        out.push(`<rect x="${px}" y="${pillY}" width="${w}" height="34" rx="8" fill="${acc(i)}" opacity="0.14"/>`);
        out.push(`<text x="${px + w / 2}" y="${pillY + 23}" text-anchor="middle" font-family="${HFONT}" font-size="14" font-weight="800" fill="${acc(i)}">${esc(t)}</text>`);
        px += w + 12;
      });
      // part columns: numbered title + code box (light, tinted) + desc
      const n = Math.max(1, parts.length), cgap = 14;
      const cw = Math.floor((rightW - cgap * (n - 1)) / n);
      const colTop = pillY + 50;
      let maxColBottom = colTop;
      parts.forEach((pt, i) => {
        const cx = rx + i * (cw + cgap);
        const col = acc(i);
        out.push(`<text x="${cx}" y="${colTop + 16}" font-family="${HFONT}" font-size="15" font-weight="800" fill="${col}">${esc(((i + 1) + '. ' + String(pt.name || '').toUpperCase()).slice(0, 22))}</text>`);
        let by2 = colTop + 30, bottom = by2;
        const code = (pt.code || '').toString();
        if (code) {
          const cl = code.split('\n').slice(0, 8).map((s) => s.replace(/\t/g, '  '));
          const clh = 19, cpad = 13, boxH = cpad * 2 + cl.length * clh;
          out.push(`<rect x="${cx}" y="${by2}" width="${cw}" height="${boxH}" rx="10" fill="${col}" fill-opacity="0.06" stroke="${col}" stroke-opacity="0.22" stroke-width="1.1"/>`);
          cl.forEach((ln, li) => out.push(`<text x="${cx + 13}" y="${by2 + cpad + 13 + li * clh}" font-family="${MONO}" font-size="13" fill="${NAVY}">${esc(ln.slice(0, Math.floor((cw - 26) / 7.6)))}</text>`));
          bottom = by2 + boxH;
        }
        if (pt.desc) {
          const d = wrap(pt.desc, chars(cw, 14), 4);
          out.push(`<text x="${cx}" y="${bottom + (code ? 22 : 16)}" font-family="${FONT}" font-size="14" font-weight="400" fill="${MUTED}">${tspans(d, cx, '1.4em')}</text>`);
          bottom += (code ? 22 : 16) + (d.length - 1) * 20 + 6;
        }
        maxColBottom = Math.max(maxColBottom, bottom);
      });
      rH = (maxColBottom - y);
    }
    y += Math.max(lH, rH) + 34;
  }

  // ---- comparison: two pros/cons panels ----
  if (c.comparison && (c.comparison.left || c.comparison.right)) {
    const cmp = c.comparison;
    y += label(y, cmp.heading || 'Comparison', NAVY);
    const gap = 24, pw = Math.floor((innerW - gap) / 2);
    const panels = [cmp.left, cmp.right].filter(Boolean);
    const measure = (pn, col) => {
      let h = 34; // title
      const d = wrap(pn.desc || '', chars(pw - 48, 16), 2);
      h += d.length * 22 + 14;
      const pros = (pn.pros || []).slice(0, 3), cons = (pn.cons || []).slice(0, 3);
      if (pros.length) h += 22 + pros.length * 26 + 6;
      if (cons.length) h += 22 + cons.length * 26 + 6;
      if (pn.best) h += wrap('Best for: ' + pn.best, chars(pw - 48, 15), 2).length * 20 + 14;
      return h + 24;
    };
    const ph = Math.max(...panels.map((pn) => measure(pn)));
    panels.forEach((pn, i) => {
      const col = acc(i); // panel 0 indigo, panel 1 pink
      const x = PAD + i * (pw + gap);
      out.push(`<rect x="${x}" y="${y}" width="${pw}" height="${ph}" rx="16" fill="${col}" fill-opacity="0.05" stroke="${col}" stroke-opacity="0.22" stroke-width="1.3"/>`);
      let cy = y + 36;
      out.push(`<text x="${x + 24}" y="${cy}" font-family="${HFONT}" font-size="20" font-weight="800" fill="${col}">${esc(String(pn.title || '').slice(0, 42))}</text>`);
      const d = wrap(pn.desc || '', chars(pw - 48, 16), 2);
      if (d.length) { out.push(`<text x="${x + 24}" y="${cy + 24}" font-family="${FONT}" font-size="16" fill="${BODY}">${tspans(d, x + 24, '1.35em')}</text>`); cy += 24 + (d.length - 1) * 22; }
      cy += 14;
      const pros = (pn.pros || []).slice(0, 3), cons = (pn.cons || []).slice(0, 3);
      if (pros.length) {
        cy += 22; out.push(`<text x="${x + 24}" y="${cy}" font-family="${HFONT}" font-size="13" font-weight="800" letter-spacing="1" fill="${GREEN}">ADVANTAGES</text>`);
        pros.forEach((pr) => { cy += 26; out.push(tick(x + 24, cy - 5, GREEN) + `<text x="${x + 46}" y="${cy}" font-family="${FONT}" font-size="15" fill="${BODY}">${esc(String(pr).slice(0, chars(pw - 70, 15)))}</text>`); });
        cy += 6;
      }
      if (cons.length) {
        cy += 22; out.push(`<text x="${x + 24}" y="${cy}" font-family="${HFONT}" font-size="13" font-weight="800" letter-spacing="1" fill="${RED}">DISADVANTAGES</text>`);
        cons.forEach((cr) => { cy += 26; out.push(cross(x + 25, cy - 5, RED) + `<text x="${x + 46}" y="${cy}" font-family="${FONT}" font-size="15" fill="${BODY}">${esc(String(cr).slice(0, chars(pw - 70, 15)))}</text>`); });
        cy += 6;
      }
      if (pn.best) { const b = wrap('Best for: ' + pn.best, chars(pw - 48, 15), 2); out.push(`<text x="${x + 24}" y="${cy + 24}" font-family="${FONT}" font-size="15" font-weight="700" fill="${col}">${tspans(b, x + 24, '1.35em')}</text>`); }
    });
    y += ph + 34;
  }

  // ---- flow strip (numbered icon steps) ----
  if (c.flow && Array.isArray(c.flow.steps) && c.flow.steps.length >= 2) {
    y += label(y, c.flow.heading || 'How it works', PAL[0]);
    const steps = c.flow.steps.slice(0, 7);
    const n = steps.length, gap = 18, r = 30;
    const cw = Math.floor((innerW - gap * (n - 1)) / n);
    const top = y + 6, cyc = top + r;
    steps.forEach((s, i) => {
      const cx = PAD + i * (cw + gap) + cw / 2;
      out.push(`<circle cx="${cx}" cy="${cyc}" r="${r}" fill="${acc(i)}" opacity="0.14"/>`);
      out.push(iconSvg(s.icon || 'bolt', cx - 16, cyc - 16, 32, acc(i), false));
      const lab = wrap(`${i + 1}. ${s.label || ''}`, Math.floor(cw / 8), 2);
      out.push(`<text x="${cx}" y="${cyc + r + 22}" text-anchor="middle" font-family="${HFONT}" font-size="14" font-weight="700" fill="${NAVY}">${tspans(lab, cx, '1.2em')}</text>`);
      if (i < n - 1) {
        const ax = PAD + i * (cw + gap) + cw + 2, ax2 = ax + gap - 4;
        out.push(`<path d="M${ax} ${cyc}H${ax2}" stroke="${MUTED}" stroke-width="2.4" stroke-linecap="round"/><path d="M${ax2 - 6} ${cyc - 5}L${ax2} ${cyc}L${ax2 - 6} ${cyc + 5}" fill="none" stroke="${MUTED}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`);
      }
    });
    y += 6 + r * 2 + 64;
  }

  // ---- bottom: checklist (left) + table (right) ----
  const hasChecks = Array.isArray(c.takeaways) && c.takeaways.length;
  const tableOk = c.table && Array.isArray(c.table.columns) && c.table.columns.length;
  const drawChecklist = (x, top, w, items) => {
    let cy = top;
    items.slice(0, 7).forEach((it) => {
      cy += 32;
      out.push(`<circle cx="${x + 11}" cy="${cy - 5}" r="11" fill="${GREEN}" opacity="0.16"/>` + tick(x + 5, cy - 7, GREEN));
      const t = wrap(String(it), chars(w - 40, 15), 2);
      out.push(`<text x="${x + 34}" y="${cy}" font-family="${FONT}" font-size="15" fill="${BODY}">${tspans(t, x + 34, '1.3em')}</text>`);
      cy += (t.length - 1) * 20;
    });
    return cy - top;
  };
  const drawTable = (x, top, w, tb) => {
    const cols = tb.columns.slice(0, 5);
    const rows = (Array.isArray(tb.rows) ? tb.rows : []).slice(0, 7).map((r) => (Array.isArray(r) ? r : []).slice(0, cols.length));
    const n = cols.length || 1, colW = Math.floor(w / n), headH = 44, rowH = 40;
    out.push(`<rect x="${x}" y="${top}" width="${w}" height="${headH}" rx="8" fill="${NAVY}"/>`);
    cols.forEach((cn, i) => out.push(`<text x="${x + i * colW + 12}" y="${top + 28}" font-family="${HFONT}" font-size="13.5" font-weight="800" fill="#ffffff">${esc(String(cn).slice(0, Math.floor((colW - 16) / 8)))}</text>`));
    let ry = top + headH;
    rows.forEach((row, ri) => {
      if (ri % 2 === 1) out.push(`<rect x="${x}" y="${ry}" width="${w}" height="${rowH}" fill="${BG2}"/>`);
      cols.forEach((_, ci) => {
        const cell = row[ci] == null ? '' : String(row[ci]);
        out.push(`<text x="${x + ci * colW + 12}" y="${ry + 26}" font-family="${FONT}" font-size="13.5" fill="${ci === 0 ? NAVY : BODY}" font-weight="${ci === 0 ? 700 : 400}">${esc(cell.slice(0, Math.floor((colW - 16) / 7.4)))}</text>`);
      });
      ry += rowH;
    });
    out.push(`<rect x="${x}" y="${top}" width="${w}" height="${ry - top}" rx="8" fill="none" stroke="${LINE}" stroke-width="1.2"/>`);
    return ry - top;
  };

  if (hasChecks && tableOk) {
    const gap = 30, lw = Math.round(innerW * 0.36), rw = innerW - lw - gap, rx = PAD + lw + gap;
    label(y, 'Key takeaways', GREEN, PAD, lw);
    label(y, c.table.heading || 'At a glance', NAVY, rx, rw);
    const h1 = drawChecklist(PAD, y + 34, lw, c.takeaways);
    const h2 = drawTable(rx, y + 40, rw, c.table);
    y += 40 + Math.max(h1, h2) + 34;
  } else if (tableOk) {
    y += label(y, c.table.heading || 'At a glance', NAVY);
    y += drawTable(PAD, y + 6, innerW, c.table) + 34;
  } else if (hasChecks) {
    label(y, 'Key takeaways', GREEN);
    y += 34 + drawChecklist(PAD, y + 34, innerW, c.takeaways) + 34;
  }

  // ---- footer callout (navy) ----
  {
    const ft = wrap(c.takeaway || '', chars(innerW - 200, 22), 2);
    const fh = Math.max(92, 36 + ft.length * 30);
    out.push(`<rect x="${PAD}" y="${y}" width="${innerW}" height="${fh}" rx="14" fill="${NAVY}"/>`);
    out.push(`<rect x="${PAD}" y="${y}" width="7" height="${fh}" rx="3.5" fill="${PAL[0]}"/>`);
    if (ft.length) out.push(`<text x="${PAD + 34}" y="${y + fh / 2 - (ft.length - 1) * 15 + 8}" font-family="${HFONT}" font-size="22" font-weight="700" fill="#ffffff">${tspans(ft, PAD + 34, '1.3em')}</text>`);
    const brand = (c.brandHandle || '').trim();
    if (brand) out.push(`<text x="${W - PAD - 28}" y="${y + fh / 2 + 8}" text-anchor="end" font-family="${FONT}" font-size="17" font-weight="700" fill="#b8c0e0">${esc(brand.slice(0, 28))}</text>`);
    y += fh;
  }

  const H = Math.round(y + PAD);
  // background: white + two very faint accent circles (subtle depth).
  out[BG_SLOT] =
    `<rect width="${W}" height="${H}" fill="#ffffff"/>` +
    `<circle cx="${W - 120}" cy="320" r="240" fill="${PAL[0]}" opacity="0.05"/>` +
    `<circle cx="100" cy="${H - 360}" r="200" fill="${PAL[1]}" opacity="0.045"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}

function buildInfographicSvg(content, themeKey = 'dark_tech', gradientPreset = 'indigo', fontStyle = 'classic') {
  // Strip markdown markers from all content strings so headings render uniformly.
  content = sanitizeContent(content || {});
  const fonts = resolveFonts(fontStyle);
  if (themeKey === 'dev_poster') return buildDevPosterSvg(content, fonts);
  const c = content;
  const sketch = themeKey === 'sketch_notes';
  const grid = themeKey === 'grid_light';
  const gradientMesh = themeKey === 'gradient_mesh';
  const gradientGeo = themeKey === 'gradient_geo';
  const gradientAurora = themeKey === 'gradient_aurora';
  const devPoster = themeKey === 'dev_poster';
  const NAVY = '#0f1734'; // dev_poster header/footer band color
  const gradientTheme = gradientMesh || gradientGeo || gradientAurora;
  const G = resolveGradient(gradientPreset);

  let p = palette(themeKey);
  // Gradient themes derive their accent from the chosen preset.
  if (gradientTheme) {
    p = { ...p, accent: gradientMesh ? G.onDark : G.onLight, accent2: gradientMesh ? G.stops[2] : G.stops[0] };
  }
  const st = THEME_STYLE[themeKey] || THEME_STYLE.dark_tech;
  const W = 1200, H = 1500, PAD = 64, innerW = W - PAD * 2;
  const FONT = fonts.body;      // body / subtitle / descriptions / pills
  const HFONT = fonts.heading;  // eyebrow / title / section headers / card titles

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

  function sectionHeader(x, y, text, color, num) {
    const t = String(text).toUpperCase();
    // Optional colored number badge (dev_poster) before the label.
    let labelX = x, badge = '';
    if (num != null) {
      badge =
        `<rect x="${x}" y="${y - 22}" width="30" height="30" rx="8" fill="${color}" opacity="0.16"/>` +
        `<text x="${x + 15}" y="${y}" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="800" fill="${color}">${num}</text>`;
      labelX = x + 42;
    }
    const labelW = t.length * 12.5 + 14;
    return badge +
      `<text x="${labelX}" y="${y}" font-family="${HFONT}" font-size="19" font-weight="700" letter-spacing="2" fill="${color}">${esc(t)}</text>` +
      `<line x1="${labelX + labelW}" y1="${y - 6}" x2="${W - PAD}" y2="${y - 6}" stroke="${color}" stroke-width="1.4" opacity="0.28"/>`;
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

  // ---- brand chip ---- (dev_poster shows the handle in its navy footer instead)
  if (brand && !devPoster) {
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
  if (devPoster) {
    // Full-bleed NAVY MASTHEAD: eyebrow + big white title + subtitle, with an
    // accent icon badge in the top-right corner (mirrors the reference posters).
    const eyeText = (c.eyebrow || 'INSIGHT').toUpperCase();
    const mTitle = wrap(c.title || 'Untitled', 20, 2);
    const mSub = wrap(c.subtitle || '', 66, 2);
    const tSize = 62, tlh = tSize * 1.06;
    const eyeY = 78;
    const titleY = eyeY + 64;
    const titleBottom = titleY + (mTitle.length - 1) * tlh;
    const subY = titleBottom + 50;
    const bandH = (mSub.length ? subY + (mSub.length - 1) * 34 + 36 : titleBottom + 42);
    const badge = 60, bgx = W - PAD - badge, bgy = 56;
    out.push(`<rect x="0" y="0" width="${W}" height="${bandH}" fill="${NAVY}"/>`);
    out.push(`<rect x="${bgx}" y="${bgy}" width="${badge}" height="${badge}" rx="15" fill="${p.accent}"/>`);
    out.push(iconSvg(flow[0]?.icon || cards[0]?.icon || 'bolt', bgx + 16, bgy + 16, 28, '#ffffff', false));
    out.push(`<text x="${PAD}" y="${eyeY}" font-family="${FONT}" font-size="20" font-weight="700" letter-spacing="3" fill="#a5b4fc">${esc(eyeText)}</text>`);
    out.push(`<text x="${PAD}" y="${titleY}" font-family="${FONT}" font-size="${tSize}" font-weight="800" fill="#ffffff">${tspans(mTitle, PAD, '1.06em')}</text>`);
    if (mSub.length) out.push(`<text x="${PAD}" y="${subY}" font-family="${FONT}" font-size="24" font-weight="400" fill="#b8c0e0">${tspans(mSub, PAD, '1.3em')}</text>`);
    y = bandH + 34;
  } else {
    out.push(`<text x="${PAD}" y="${y}" font-family="${HFONT}" font-size="22" font-weight="700" letter-spacing="3" fill="${p.accent}">${esc((c.eyebrow || 'INSIGHT').toUpperCase())}</text>`);
    y += 26;
    const titleLines = wrap(c.title || 'Untitled', 18, 2);
    if (sketch) {
      titleLines.forEach((ln, i) => {
        const w = Math.min(ln.length * 40 + 24, innerW);
        out.push(`<rect x="${PAD - 6}" y="${y + 14 + i * 75}" width="${w}" height="56" rx="8" fill="${p.accent}" opacity="0.22" filter="url(#rough)"/>`);
      });
    }
    out.push(`<text x="${PAD}" y="${y + 58}" font-family="${HFONT}" font-size="72" font-weight="800" fill="${p.title}">${tspans(titleLines, PAD, '1.04em')}</text>`);
    y += 58 + (titleLines.length - 1) * 75 + 26;
    const subLines = wrap(c.subtitle || '', 62, 2);
    if (subLines.length) {
      out.push(`<text x="${PAD}" y="${y + 22}" font-family="${FONT}" font-size="26" font-weight="400" fill="${p.body}">${tspans(subLines, PAD, '1.3em')}</text>`);
      y += 22 + (subLines.length - 1) * 34 + 30;
    } else y += 16;
  }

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
    } else if (devPoster) {
      // light accent-tinted card (the navy is already used by the masthead).
      out.push(
        `<rect x="${PAD}" y="${y}" width="${innerW}" height="${bandH}" rx="14" fill="${p.accent}" fill-opacity="0.07"/>` +
        `<rect x="${PAD}" y="${y}" width="${innerW}" height="${bandH}" rx="14" fill="none" stroke="${p.accent}" stroke-opacity="0.28" stroke-width="1.3"/>` +
        `<rect x="${PAD}" y="${y}" width="7" height="${bandH}" rx="3.5" fill="${p.accent}"/>` +
        `<text x="${PAD + 30}" y="${y + 28}" font-family="${FONT}" font-size="15" font-weight="700" letter-spacing="2" fill="${p.accent}">KEY IDEA</text>` +
        `<text x="${PAD + 30}" y="${y + 56}" font-family="${FONT}" font-size="24" font-weight="700" fill="${p.title}">${tspans(lines, PAD + 30, '1.3em')}</text>`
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
    out.push(sectionHeader(PAD, y, c.flowTitle || 'How it works', devPoster ? p.accent : p.muted, devPoster ? 1 : undefined));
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
        `<text x="${bx + boxW / 2}" y="${y + 100}" text-anchor="middle" font-family="${HFONT}" font-size="18" font-weight="700" fill="${p.title}">${tspans(wrap(f.label, Math.floor(boxW / 9), 2), bx + boxW / 2, '1.2em')}</text>` +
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
    out.push(sectionHeader(PAD, y, c.cardsTitle || 'Key approaches', devPoster ? p.accent : p.muted, devPoster ? (flow.length >= 2 ? 2 : 1) : undefined));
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
      // dev_poster: a colored left accent bar + the card title in the card's
      // color, so each card reads as its own colored section (like the reference).
      const lead = devPoster ? `<rect x="${cx}" y="${cy + 14}" width="6" height="${cardH - 28}" rx="3" fill="${col}"/>` : '';
      out.push(
        pr.open +
        lead +
        iconTile +
        iconSvg(cd.icon, tileX + 12, tileY + 12, 28, col, sketch) +
        titleHi +
        `<text x="${cx + 92}" y="${cy + 52}" font-family="${HFONT}" font-size="23" font-weight="800" fill="${devPoster ? col : p.title}">${tspans(wrap(title, Math.floor((cardW - 110) / (23 * 0.55)), 1), cx + 92)}</text>` +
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
  } else if (devPoster) {
    // navy footer bar (echoes the masthead) with the takeaway + brand handle.
    out.push(
      `<rect x="${PAD}" y="${fy}" width="${innerW}" height="${footerH}" rx="14" fill="${NAVY}"/>` +
      `<rect x="${PAD}" y="${fy}" width="7" height="${footerH}" rx="3.5" fill="${p.accent}"/>` +
      `<text x="${PAD + 30}" y="${fy + footerH / 2 + 8}" font-family="${FONT}" font-size="23" font-weight="700" fill="#ffffff">${tspans(ftLines, PAD + 30, '1.25em')}</text>` +
      (brand ? `<text x="${W - PAD - 30}" y="${fy + footerH / 2 + 8}" text-anchor="end" font-family="${FONT}" font-size="18" font-weight="700" fill="#b8c0e0">${esc(brand.slice(0, 24))}</text>` : '')
    );
  } else {
    out.push(
      `<rect x="${PAD}" y="${fy}" width="${innerW}" height="${footerH}" rx="${Math.min(st.rx, 14)}" fill="${p.accent}"/>` +
      `<text x="${PAD + 30}" y="${fy + footerH / 2 + 8}" font-family="${FONT}" font-size="23" font-weight="700" fill="${p.onAccent}">${tspans(ftLines, PAD + 30, '1.25em')}</text>`
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}

module.exports = { buildInfographicSvg, sanitizeSvgTextNodes, PALETTES, iconSvg, ICONS, esc, wrap, tspans };
