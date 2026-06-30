// ---------------------------------------------------------------------------
// Font presets for the SVG infographic + carousel renderers.
//
// resvg does NOT use the OS font menu the way a browser does — it only sees
// fonts you explicitly hand it (or whatever happens to be installed on the
// host). Relying on "Arial" worked on a Windows dev box but silently falls back
// to a serif on a bare Linux server. So we BUNDLE the actual .ttf files (in
// ../assets/fonts) and load them into every Resvg render — the chosen font then
// renders byte-identically on any OS.
//
// A font choice is a PAIR: a display family for headings/labels + a readable
// family for body/bullets. Code blocks always stay monospace. The user picks
// ONE preset; the renderers apply heading-vs-body automatically.
// ---------------------------------------------------------------------------
const path = require('path');
const fs = require('fs');

const FONT_DIR = path.resolve(__dirname, '../assets/fonts');

// Static weights we ship: Regular(400) + Bold(700) for body families; Bold(700)
// for heading-only display families; one monospace for code. resvg matches by
// family name + weight, so `font-family="Inter"` + `font-weight="700"` picks
// Inter-Bold automatically.
const FONT_FILENAMES = [
  'Inter-Regular.ttf',
  'Inter-Bold.ttf',
  'Poppins-Regular.ttf',
  'Poppins-Bold.ttf',
  'PlayfairDisplay-Bold.ttf',
  'Lora-Regular.ttf',
  'Lora-Bold.ttf',
  'Montserrat-Bold.ttf',
  'SpaceGrotesk-Bold.ttf',
  'JetBrainsMono-Regular.ttf',
];

// Absolute paths to the files that actually exist (guards a partial deploy: a
// missing file is dropped rather than making the whole Resvg constructor throw).
const FONT_FILES = FONT_FILENAMES
  .map((f) => path.join(FONT_DIR, f))
  .filter((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });

// Read every font ONCE at module load and reuse the buffers on every render.
// Passing fontBuffers (instead of fontFiles) avoids re-reading ~450KB from disk
// on each rasterize — important since a carousel renders many slides. Loaded
// once per worker thread (~450KB), so memory stays flat and renders stay fast.
const FONT_BUFFERS = FONT_FILES
  .map((f) => {
    try {
      return fs.readFileSync(f);
    } catch {
      return null;
    }
  })
  .filter(Boolean);

const MONO_STACK = "'JetBrains Mono', Consolas, 'DejaVu Sans Mono', monospace";

// key → { label, heading family, body family }. heading/body are the font
// FAMILY NAMES embedded in the bundled .ttf files (what resvg matches on).
const FONT_PRESETS = {
  classic: { label: 'Classic', heading: 'Inter', body: 'Inter' },
  friendly: { label: 'Friendly', heading: 'Poppins', body: 'Poppins' },
  editorial: { label: 'Editorial', heading: 'Playfair Display', body: 'Lora' },
  bold: { label: 'Bold', heading: 'Montserrat', body: 'Inter' },
  tech: { label: 'Tech', heading: 'Space Grotesk', body: 'Inter' },
};

const DEFAULT_FONT_STYLE = 'classic';
const VALID_FONT_STYLES = Object.keys(FONT_PRESETS);

// Always end the family list with the generic sans stack so a glyph missing from
// the chosen face (rare) still renders rather than tofu.
const stack = (name) => `'${name}', Arial, Helvetica, sans-serif`;

/**
 * Resolves a preset key → ready-to-interpolate font-family strings.
 * @param {string} key one of VALID_FONT_STYLES (falls back to DEFAULT_FONT_STYLE)
 * @returns {{key:string, heading:string, body:string, mono:string, headingName:string, bodyName:string}}
 */
function resolveFonts(key) {
  const k = FONT_PRESETS[key] ? key : DEFAULT_FONT_STYLE;
  const p = FONT_PRESETS[k];
  return {
    key: k,
    heading: stack(p.heading),
    body: stack(p.body),
    mono: MONO_STACK,
    headingName: p.heading,
    bodyName: p.body,
  };
}

// The Resvg `font` option, shared by the worker-thread and inline render paths.
// loadSystemFonts:false → deterministic output regardless of host fonts; any
// unmatched family falls back to the bundled Inter.
function resvgFontOption() {
  return {
    loadSystemFonts: false,
    fontBuffers: FONT_BUFFERS,
    defaultFontFamily: 'Inter',
  };
}

module.exports = {
  FONT_DIR,
  FONT_FILES,
  FONT_BUFFERS,
  FONT_PRESETS,
  DEFAULT_FONT_STYLE,
  VALID_FONT_STYLES,
  MONO_STACK,
  resolveFonts,
  resvgFontOption,
};
