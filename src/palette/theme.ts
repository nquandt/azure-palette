import type { ThemePref } from '../shared/types.ts';

export interface ThemeVars {
  mode: 'light' | 'dark';
  bg: string;
  fg: string;
  muted: string;
  border: string;
  accent: string;
  selected: string;
  hover: string;
  font: string;
}

const FONT = '"Segoe UI", "Segoe UI Web (West European)", system-ui, -apple-system, BlinkMacSystemFont, Roboto, "Helvetica Neue", sans-serif';

/** Fluent-style defaults, close to the portal's own colors. */
export const THEMES: Record<'light' | 'dark', ThemeVars> = {
  light: {
    mode: 'light', bg: '#ffffff', fg: '#323130', muted: '#605e5c', border: '#e1dfdd',
    accent: '#0078d4', selected: '#e1effa', hover: '#f3f2f1', font: FONT,
  },
  dark: {
    mode: 'dark', bg: '#1b1a19', fg: '#faf9f8', muted: '#a19f9d', border: '#3b3a39',
    accent: '#2899f5', selected: '#11314c', hover: '#292827', font: FONT,
  },
};

function luminance(color: string): number | undefined {
  const m = color.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (!m) return undefined;
  const [r, g, b] = [m[1], m[2], m[3]].map((v) => Number(v) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Reads the portal theme. The portal puts `fxs-mode-dark` (or light) on <body>
 * and its colors in CSS variables such as --colorTextPrimary.
 */
export function readPortalTheme(doc: Document = document): ThemeVars | undefined {
  const body = doc.body;
  if (!body) return undefined;
  const cls = body.classList;
  let mode: 'light' | 'dark' | undefined;
  if (cls.contains('fxs-mode-dark')) mode = 'dark';
  else if (cls.contains('fxs-mode-light')) mode = 'light';
  const cs = getComputedStyle(body);
  if (!mode) {
    const l = luminance(cs.backgroundColor);
    if (l === undefined || cs.backgroundColor === 'rgba(0, 0, 0, 0)') return undefined;
    mode = l < 0.5 ? 'dark' : 'light';
  }
  const base = THEMES[mode];
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    mode,
    bg: v('--colorControlBackground', base.bg),
    fg: v('--colorTextPrimary', base.fg),
    muted: v('--colorTextSecondary', base.muted),
    border: v('--colorControlBorderSecondary', base.border),
    accent: v('--colorTextBrand', base.accent),
    selected: base.selected,
    hover: v('--colorControlBackgroundHover', base.hover),
    font: cs.fontFamily || base.font,
  };
}

export function resolveTheme(pref: ThemePref, doc?: Document): ThemeVars {
  if (pref === 'light' || pref === 'dark') return THEMES[pref];
  if (pref === 'auto') {
    const t = readPortalTheme(doc);
    if (t) return t;
  }
  return matchMedia('(prefers-color-scheme: dark)').matches ? THEMES.dark : THEMES.light;
}

export function applyTheme(el: HTMLElement, t: ThemeVars): void {
  el.dataset.mode = t.mode;
  el.style.setProperty('--ap-bg', t.bg);
  el.style.setProperty('--ap-fg', t.fg);
  el.style.setProperty('--ap-muted', t.muted);
  el.style.setProperty('--ap-border', t.border);
  el.style.setProperty('--ap-accent', t.accent);
  el.style.setProperty('--ap-selected', t.selected);
  el.style.setProperty('--ap-hover', t.hover);
  el.style.setProperty('--ap-font', t.font);
}
