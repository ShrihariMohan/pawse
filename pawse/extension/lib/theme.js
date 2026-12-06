// Theme: light/dark/system mode plus custom primary & secondary accent colors.
// Applies to the side panel, Settings and Workspace (all share sidepanel.css tokens). Pure helpers
// plus a DOM applier. Stored in chrome.storage.local under `theme`.

export const THEME_MODES = ['system', 'light', 'dark'];

export const DEFAULT_THEME = { mode: 'system', primary: '#17936d', secondary: '#2f7dd1' };

export const PRESETS = [
  { id: 'mint', name: 'Mint', primary: '#17936d', secondary: '#2f7dd1' },
  { id: 'ocean', name: 'Ocean', primary: '#0e7fb8', secondary: '#6b4de6' },
  { id: 'violet', name: 'Violet', primary: '#7a44d1', secondary: '#c4366e' },
  { id: 'amber', name: 'Amber', primary: '#b8720a', secondary: '#1f9e78' },
  { id: 'rose', name: 'Rose', primary: '#c4366e', secondary: '#2f7dd1' },
  { id: 'slate', name: 'Slate', primary: '#4a5a6a', secondary: '#0e7fb8' },
];

export function sanitizeTheme(t) {
  const out = { ...DEFAULT_THEME };
  if (!t || typeof t !== 'object') return out;
  if (THEME_MODES.includes(t.mode)) out.mode = t.mode;
  if (/^#[0-9a-fA-F]{6}$/.test(t.primary)) out.primary = t.primary.toLowerCase();
  if (/^#[0-9a-fA-F]{6}$/.test(t.secondary)) out.secondary = t.secondary.toLowerCase();
  return out;
}

// ---------- colour maths ----------
const hexToRgb = (h) => { const n = parseInt(h.slice(1), 16); return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }; };
const rgbToHex = ({ r, g, b }) => '#' + [r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
const lum = ({ r, g, b }) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
export function contrastRatio(hex1, hex2) { const l1 = lum(hexToRgb(hex1)); const l2 = lum(hexToRgb(hex2)); const hi = Math.max(l1, l2); const lo = Math.min(l1, l2); return (hi + 0.05) / (lo + 0.05); }

const WHITE = { r: 255, g: 255, b: 255 };
const BLACK = { r: 0, g: 0, b: 0 };

// Derives the accent token set for one base colour, light or dark.
function accentVars(base, prefix, isDark, surfaceHex) {
  const c = hexToRgb(base);
  const surface = hexToRgb(surfaceHex);
  if (isDark) {
    const bright = mix(c, WHITE, 0.28);
    return {
      [`--${prefix}`]: rgbToHex(mix(c, WHITE, 0.12)),
      [`--${prefix}-ink`]: rgbToHex(mix(c, WHITE, 0.5)),
      [`--${prefix}-soft`]: rgbToHex(mix(c, surface, 0.72)),
      [`--${prefix}-dot`]: rgbToHex(bright),
    };
  }
  return {
    [`--${prefix}`]: base,
    [`--${prefix}-ink`]: rgbToHex(mix(c, BLACK, 0.22)),
    [`--${prefix}-soft`]: rgbToHex(mix(c, surface, 0.84)),
    [`--${prefix}-dot`]: rgbToHex(mix(c, WHITE, 0.08)),
  };
}

// The full set of CSS variables to inline, given the theme and whether the effective scheme is dark.
export function themeVars(theme, isDark) {
  const t = sanitizeTheme(theme);
  const surfaceHex = isDark ? '#19212a' : '#ffffff';
  const vars = { ...accentVars(t.primary, 'mint', isDark, surfaceHex) };
  // Secondary drives focus/links and a secondary accent.
  const secBase = isDark ? rgbToHex(mix(hexToRgb(t.secondary), WHITE, 0.2)) : t.secondary;
  vars['--focus'] = secBase;
  vars['--accent2'] = secBase;
  return vars;
}

export function effectiveDark(theme) {
  const t = sanitizeTheme(theme);
  if (t.mode === 'dark') return true;
  if (t.mode === 'light') return false;
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

// ---------- DOM applier ----------
let mql = null;
let current = null;
export function applyTheme(theme, root = (typeof document !== 'undefined' ? document.documentElement : null)) {
  if (!root) return;
  current = sanitizeTheme(theme);
  const isDark = effectiveDark(current);
  root.setAttribute('data-theme', isDark ? 'dark' : 'light');
  root.style.colorScheme = isDark ? 'dark' : 'light';
  const vars = themeVars(current, isDark);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
}

// Re-applies when the OS scheme changes while mode is 'system'. Call once per page.
export function watchSystemTheme(getTheme) {
  if (typeof matchMedia !== 'function') return;
  mql = matchMedia('(prefers-color-scheme: dark)');
  const handler = () => { const t = getTheme(); if (sanitizeTheme(t).mode === 'system') applyTheme(t); };
  mql.addEventListener ? mql.addEventListener('change', handler) : mql.addListener(handler);
}

// Loads the saved theme from storage and applies it. Safe to call before the worker connects.
export async function bootTheme() {
  try {
    const { theme } = await chrome.storage.local.get('theme');
    applyTheme(theme || DEFAULT_THEME);
    watchSystemTheme(() => current || DEFAULT_THEME);
    chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.theme) applyTheme(ch.theme.newValue || DEFAULT_THEME); });
  } catch { applyTheme(DEFAULT_THEME); }
}
