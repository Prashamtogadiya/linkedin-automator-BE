// ─────────────────────────────────────────────────────────────────────────────
// GRADIENT PRESETS — user-selectable color sets for the gradient_mesh ("Glow
// Gradient": dark, glowing blobs), gradient_geo (light, geometric shapes) and
// gradient_aurora ("Mesh Gradient": light, full-canvas pastel mesh) themes.
//
//   stops   : the 3 gradient colors (used for the background gradient + shapes).
//   onDark  : a legible accent color on a DARK canvas (gradient_mesh).
//   onLight : a legible (darker) accent color on a LIGHT canvas (gradient_geo /
//             gradient_aurora).
//
// Mirrored on the frontend in linkf/src/lib/api.ts (GRADIENT_PRESETS).
// ─────────────────────────────────────────────────────────────────────────────
const GRADIENTS = {
  indigo:  { name: 'Indigo',  stops: ['#6366f1', '#a855f7', '#ec4899'], onDark: '#c4b5fd', onLight: '#6d28d9' },
  sunset:  { name: 'Sunset',  stops: ['#f97316', '#ec4899', '#8b5cf6'], onDark: '#fdba74', onLight: '#c2410c' },
  ocean:   { name: 'Ocean',   stops: ['#06b6d4', '#3b82f6', '#6366f1'], onDark: '#7dd3fc', onLight: '#0369a1' },
  emerald: { name: 'Emerald', stops: ['#10b981', '#14b8a6', '#06b6d4'], onDark: '#6ee7b7', onLight: '#047857' },
  rose:    { name: 'Rose',    stops: ['#f43f5e', '#ec4899', '#d946ef'], onDark: '#fda4af', onLight: '#be123c' },
  amber:   { name: 'Amber',   stops: ['#f59e0b', '#f97316', '#eab308'], onDark: '#fcd34d', onLight: '#b45309' },
  slate:   { name: 'Slate',   stops: ['#94a3b8', '#64748b', '#475569'], onDark: '#cbd5e1', onLight: '#334155' },
};

const GRADIENT_KEYS = Object.keys(GRADIENTS);
const DEFAULT_GRADIENT = 'indigo';

/** Returns the preset for a key, falling back to the default. Never throws. */
function resolveGradient(preset) {
  return GRADIENTS[preset] || GRADIENTS[DEFAULT_GRADIENT];
}

module.exports = { GRADIENTS, GRADIENT_KEYS, DEFAULT_GRADIENT, resolveGradient };
