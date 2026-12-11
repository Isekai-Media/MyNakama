/** The themes and the spec's scales, read from the token files the way the gallery reads them. */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cssVars, loadThemes, parseScale, registryOrder } from '../gallery/tokenFiles.ts';
import { TERMINAL_THEME } from '../src/theme/terminal.ts';

const theme = (f: string) => readFileSync(new URL(`../src/theme/themes/${f}`, import.meta.url), 'utf8');
const index = theme('index.css');
const files = Object.fromEntries(readdirSync(new URL('../src/theme/themes/', import.meta.url)).map((f) => [f, theme(f)]));
const themes = loadThemes(index, files);
const roles = readFileSync(new URL('../src/theme/roles.css', import.meta.url), 'utf8');
const scale = readFileSync(new URL('../src/theme/scale.css', import.meta.url), 'utf8');

describe('themes', () => {
  it('the registry lists dark, light and purple, dark first (the default), and every theme file in the folder', () => {
    expect(themes.map((t) => t.id)).toEqual(['dark', 'light', 'purple']);
    expect(registryOrder(index).sort()).toEqual(Object.keys(files).filter((f) => f !== 'index.css').sort());
    expect(files['dark.css']).toMatch(/:root,\s*\[data-theme="dark"\]/);
  });

  it('every theme sets exactly the same variables, and its selector is its id', () => {
    const want = Object.keys(themes[0]!.vars).sort();
    for (const t of themes) {
      expect(Object.keys(t.vars).sort(), t.id).toEqual(want);
      expect(files[`${t.id}.css`], t.id).toContain(`[data-theme="${t.id}"]`);
    }
  });

  it('the dark theme is the app dark look by value (ui/src/styles/globals.css@8f73630)', () => {
    expect(themes[0]!.vars).toMatchObject({
      '--c-bg': '#0b0a14', '--c-panel': '#14111f', '--c-panel-2': '#1c1830', '--c-border': '#2a2440',
      '--c-accent': '#8b5cf6', '--c-accent-2': '#ec4899', '--c-ok': '#34d399', '--c-warn': '#fbbf24',
      '--c-err': '#f87171', '--c-text': '#f4f2fb', '--c-muted': '#9a93b5',
    });
  });

  it('every colour role reads a variable every theme sets', () => {
    const used = [...roles.matchAll(/var\((--c-[\w-]+)\)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThanOrEqual(13);
    for (const v of used) for (const t of themes) expect(t.vars[v], `${t.id} ${v}`).toBeDefined();
    for (const s of Object.values(cssVars(scale)).join(' ').matchAll(/var\((--c-[\w-]+)\)/g)) {
      for (const t of themes) expect(t.vars[s[1]!], `${t.id} ${s[1]}`).toBeDefined();
    }
  });
});

describe('the terminal palette', () => {
  it("its ground, cursor and status hues are the dark theme's, so a CLI window and the app read as one", () => {
    const dark = themes[0]!.vars;
    expect(TERMINAL_THEME.background).toBe(dark['--c-bg']);
    expect(TERMINAL_THEME.cursor).toBe(dark['--c-accent-2']);
    expect([TERMINAL_THEME.red, TERMINAL_THEME.green, TERMINAL_THEME.yellow, TERMINAL_THEME.blue])
      .toEqual([dark['--c-err'], dark['--c-ok'], dark['--c-warn'], dark['--c-info']]);
  });
});

describe('the spec as tokens', () => {
  const s = parseScale(scale);

  it('the type scale has the spec roles, each with a size and a line height', () => {
    expect(s.type.map((t) => t.role)).toEqual(['page-title', 'section', 'card-title', 'body', 'caption', 'eyebrow', 'badge', 'mono']);
    for (const t of s.type) expect(t.lineHeight, t.role).not.toBe('');
  });

  it('spacing, radius, borders, elevation and icon sizes are all present', () => {
    expect(s.spacing.map((x) => x.name)).toEqual(['--spacing', '--spacing-card', '--spacing-card-gap', '--spacing-row', '--spacing-gutter']);
    expect(s.radius.map((x) => x.name)).toEqual(['--radius-control', '--radius-card', '--radius-pill']);
    expect(s.border.map((x) => x.value)).toEqual(['1px', '2px']);
    expect(s.elevation.map((x) => x.name)).toEqual(['--shadow-control', '--shadow-raised', '--shadow-overlay', '--shadow-glow']);
    expect(s.icon.map((x) => x.value)).toEqual(['0.875rem', '1rem', '1.25rem', '1.5rem']);
  });
});
