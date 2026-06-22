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

const SIZE = 1080;
const PAD = 84;
const CONTENT_BOTTOM = SIZE - 116; // everything stays above the footer/progress bar
const FONT = 'Arial, Helvetica, sans-serif';

// Square-slide palettes — mirror the on-screen CarouselPreview + text-PDF
// palettes so the image deck matches the app's look across all themes.
const PALETTES = {
  dark_tech:     { bg: '#262624', bg2: '#30302e', fg: '#e6edf7', accent: '#38bdf8', accent2: '#818cf8', muted: '#8a8a86', dark: true },
  dark_gold:     { bg: '#0a0a0a', bg2: '#1a1100', fg: '#f5f5f5', accent: '#f5a623', accent2: '#ffd700', muted: '#8a8a8a', dark: true },
  light_blue:    { bg: '#f0f8ff', bg2: '#ddeeff', fg: '#0b2545', accent: '#1565c0', accent2: '#0288d1', muted: '#5b7088', dark: false },
  pastel_purple: { bg: '#f5f0ff', bg2: '#ebe0f5', fg: '#2a1b3d', accent: '#7c3aed', accent2: '#c026d3', muted: '#7a6e90', dark: false },
  editorial:     { bg: '#fafaf5', bg2: '#f0ede6', fg: '#1a1a1a', accent: '#dc2626', accent2: '#1c1c1c', muted: '#6b6b66', dark: false },
  warm_cream:    { bg: '#fef9e7', bg2: '#fef0c3', fg: '#3a2e10', accent: '#d97706', accent2: '#b45309', muted: '#8a7a4a', dark: false },
  sketch_notes:  { bg: '#fdfcf7', bg2: '#f7f4ea', fg: '#1f2937', accent: '#2563eb', accent2: '#16a34a', muted: '#6b7280', dark: false },
  cartoon_doodle:{ bg: '#ffffff', bg2: '#f3f4f6', fg: '#111827', accent: '#16a34a', accent2: '#2563eb', muted: '#6b7280', dark: false },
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
  sketch_notes:  { rx: 16, sq: false, multi: false, rule: false },
  cartoon_doodle:{ rx: 22, sq: false, multi: false, rule: false },
};

const accentAt = (st, p, i) => (st.multi ? st.palette[i % st.palette.length] : p.accent);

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

function defs(p, sketch) {
  return (
    `<defs>` +
    `<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${p.bg}"/><stop offset="0.55" stop-color="${p.bg2}"/><stop offset="1" stop-color="${p.bg}"/>` +
    `</linearGradient>` +
    `<filter id="glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="9"/></filter>` +
    (sketch
      ? `<filter id="rough" x="-6%" y="-6%" width="112%" height="112%"><feTurbulence type="turbulence" baseFrequency="0.013" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="3" xChannelSelector="R" yChannelSelector="G"/></filter>`
      : '') +
    `</defs>`
  );
}

function background(p, sketch) {
  const out = [`<rect width="${SIZE}" height="${SIZE}" fill="${p.dark ? 'url(#bg)' : p.bg}"/>`];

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
    `<text x="${SIZE - PAD}" y="${PAD + 10}" text-anchor="end" font-family="${FONT}" font-size="26" font-weight="700" fill="${p.muted}">${index + 1} / ${total}</text>`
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
      `<text x="${PAD}" y="${SIZE - 30}" font-family="${FONT}" font-size="24" font-weight="700" fill="${p.muted}">${esc(String(brandHandle).slice(0, 60))}</text>`
    );
  }
  const isLast = index === total - 1;
  out.push(
    `<text x="${SIZE - PAD}" y="${SIZE - 30}" text-anchor="end" font-family="${FONT}" font-size="24" font-weight="700" fill="${p.accent}">${isLast ? '♥ Save' : 'Swipe →'}</text>`
  );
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
    `<text x="${x}" y="${baseline}" font-family="${FONT}" font-size="${size}" font-weight="800" fill="${color}">${tspans(lines, x, '1.12em')}</text>`
  );
  return baseline + (lines.length - 1) * lh;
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
      `<text x="${PAD + (st.sq ? 0 : 64)}" y="${y}" font-family="${FONT}" font-size="28" font-weight="700" letter-spacing="3" fill="${p.accent}">${esc(eye)}</text>`
    );
    y += 70;
  }
  const titleEnd = titleBlock(out, p, sketch, title, PAD, y + 60, 80, 18, 4, p.fg);
  // Title underline (skip for sketch — highlighter already does the job).
  if (!sketch) out.push(titleRule(p, st, PAD, titleEnd + 30, p.accent));
  y = titleEnd + 84;
  const subLines = wrap(body, 42, 4);
  if (subLines.length) {
    out.push(
      `<text x="${PAD}" y="${y}" font-family="${FONT}" font-size="34" font-weight="400" fill="${p.muted}">${tspans(subLines, PAD, '1.4em')}</text>`
    );
  }
  return out.join('');
}

// ── CONTENT (middle): ONE idea — title + scannable bullets (+ optional stat). ─
function renderContent(p, st, sketch, index, { title, body, icon, bullets, stat }) {
  const out = [];
  // Big faint slide-number watermark for a sense of sequence.
  out.push(
    `<text x="${SIZE - 30}" y="300" text-anchor="end" font-family="${FONT}" font-size="300" font-weight="800" fill="${p.accent}" opacity="${sketch ? 0.05 : 0.06}">${String(index + 1).padStart(2, '0')}</text>`
  );

  const tileY = PAD + 26;
  const tileSize = 92;
  out.push(iconTile(p, st, sketch, icon || 'bolt', PAD, tileY, tileSize));

  // Title baseline well below the icon tile (no overlap).
  let y = titleBlock(out, p, sketch, title, PAD, tileY + tileSize + 78, 52, 26, 2, p.accent);
  // Underline + a faint full-width divider that separates title from bullets.
  if (!sketch) {
    out.push(titleRule(p, st, PAD, y + 26, p.accent));
    out.push(`<line x1="${PAD}" y1="${y + 52}" x2="${SIZE - PAD}" y2="${y + 52}" stroke="${p.fg}" stroke-width="1" opacity="0.1"/>`);
    y += 34;
  }

  if (stat && stat.value) {
    y += 96;
    const val = String(stat.value).slice(0, 10);
    out.push(
      `<text x="${PAD}" y="${y}" font-family="${FONT}" font-size="88" font-weight="800" fill="${p.fg}">${esc(val)}</text>`
    );
    // 0.7 width factor for the heavy 800-weight number (wide glyphs like % / x)
    // + a 44px gap so the label never kisses the number.
    const labX = PAD + Math.round(val.length * 88 * 0.7) + 44;
    const labChars = Math.max(6, Math.floor((SIZE - PAD - labX) / (30 * 0.55)));
    const labLines = wrap(stat.label || '', labChars, 2);
    const labStart = y - 30 - (labLines.length - 1) * 19; // vertically centered on the number
    out.push(
      `<text x="${labX}" y="${labStart}" font-family="${FONT}" font-size="30" font-weight="600" fill="${p.muted}">${tspans(labLines, labX, '1.3em')}</text>`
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
      `<text x="${PAD + 42}" y="${y}" font-family="${FONT}" font-size="${bodySize}" font-weight="500" fill="${p.fg}">${tspans(lines, PAD + 42, '1.34em')}</text>`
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

  const bodyLines = wrap(body, 36, 4);
  if (bodyLines.length) {
    out.push(
      `<text x="${PAD}" y="${y}" font-family="${FONT}" font-size="36" font-weight="500" fill="${p.accent}">${tspans(bodyLines, PAD, '1.36em')}</text>`
    );
    y += (bodyLines.length - 1) * (36 * 1.36) + 78;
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
        `<text x="${PAD + w / 2}" y="${ty}" text-anchor="middle" font-family="${FONT}" font-size="${fs}" font-weight="700" fill="${p.accent}">${esc(label)}</text>`
      );
    } else {
      out.push(
        `<rect x="${PAD}" y="${y}" width="${w}" height="60" rx="30" fill="${p.accent}"/>` +
        `<text x="${PAD + w / 2}" y="${ty}" text-anchor="middle" font-family="${FONT}" font-size="${fs}" font-weight="700" fill="${p.dark ? p.bg : '#ffffff'}">${esc(label)}</text>`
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
function buildCarouselSlideSvg(slide, { colorTheme = 'dark_tech', brandHandle = null, brandHandleType = 'account', index = 0, total = 1 } = {}) {
  const p = PALETTES[colorTheme] || PALETTES.dark_tech;
  const st = STYLE[colorTheme] || STYLE.dark_tech;
  const sketch = colorTheme === 'sketch_notes';
  const s = slide || {};
  const kind = s.kind || (index === 0 ? 'cover' : index === total - 1 ? 'cta' : 'content');

  let body;
  if (kind === 'cover') body = renderCover(p, st, sketch, s);
  else if (kind === 'cta') body = renderCta(p, st, sketch, { ...s, brandHandle, brandHandleType });
  else body = renderContent(p, st, sketch, index, s);

  // Editorial: thin ruled bands top + bottom for a newspaper feel.
  const rules = st.rule && !sketch
    ? `<line x1="${PAD}" y1="${PAD - 18}" x2="${SIZE - PAD}" y2="${PAD - 18}" stroke="${p.fg}" stroke-width="2"/>`
    : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">` +
    defs(p, sketch) +
    background(p, sketch) +
    rules +
    body +
    chrome(p, sketch, index, total, brandHandle) +
    `</svg>`
  );
}

module.exports = { buildCarouselSlideSvg, CAROUSEL_SLIDE_PALETTES: PALETTES };
