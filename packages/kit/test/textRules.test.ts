/**
 * The app's one set of text rules: seven roles, each one size, one weight and one colour,
 * defined once in `src/theme/text.css` with the colour read from the theme, and written down first in the README.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cssVars, loadThemes } from '../gallery/tokenFiles.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const textCss = () => read('../src/theme/text.css');
const scale = cssVars(read('../src/theme/scale.css'));
const themeFiles = Object.fromEntries(readdirSync(new URL('../src/theme/themes/', import.meta.url)).map((f) => [f, read(`../src/theme/themes/${f}`)]));
const themes = loadThemes(themeFiles['index.css']!, themeFiles);

const ROLES = ['page-title', 'section', 'subheader', 'body', 'hint', 'warning', 'code'] as const;

/** One `@utility type-<role> { … }` block's declarations. */
function rule(role: string): Record<string, string> {
  const m = new RegExp(`@utility\\s+type-${role}\\s*\\{([^}]*)\\}`).exec(textCss());
  if (!m) return {};
  return Object.fromEntries([...m[1]!.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1]!, d[2]!.trim()]));
}
/** A declaration's value with its `var(--x)` read from the scale (the sizes and weights are the scale's). */
const resolve = (v: string): string => v.replace(/var\((--[\w-]+)\)/g, (_, name: string) => scale[name] ?? `var(${name})`);
const rem = (v: string): number => Number.parseFloat(resolve(v));

describe('the seven text roles', () => {
  it('each is defined once, with one size, line height, weight and colour, and nothing inherited from a caption style', () => {
    const css = textCss();
    for (const role of ROLES) {
      expect(css.match(new RegExp(`@utility\\s+type-${role}\\s*\\{`, 'g')), role).toHaveLength(1);
      const d = rule(role);
      for (const prop of ['font-size', 'line-height', 'font-weight', 'color', 'font-family']) expect(d[prop], `${role} ${prop}`).toBeTruthy();
      expect(resolve(d['font-size']!), role).toMatch(/rem$/);
      expect(d['text-transform'], role).toBe('none');
      expect(d['letter-spacing'], role).toBe('normal');
    }
  });

  it('every colour is a theme variable that every theme sets, never a colour written out', () => {
    for (const role of ROLES) {
      const color = rule(role).color ?? '';
      const v = /^var\((--c-[\w-]+)\)$/.exec(color)?.[1];
      expect(v, `${role} colour ${color}`).toBeDefined();
      for (const t of themes) expect(t.vars[v!], `${t.id} ${role}`).toBeDefined();
    }
    expect(textCss()).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  it('a parent reads louder than its child: page title, section, sub-header, then body, then hint', () => {
    const size = (r: string) => rem(rule(r)['font-size'] ?? '0');
    const weight = (r: string) => Number(resolve(rule(r)['font-weight'] ?? '0'));
    expect(size('page-title')).toBeGreaterThan(size('section'));
    expect(size('section')).toBeGreaterThan(size('subheader'));
    expect(size('subheader')).toBeGreaterThan(size('body'));
    expect(size('body')).toBeGreaterThan(size('hint'));
    expect(weight('subheader')).toBeGreaterThan(weight('body'));
    expect(rule('hint').color).toBe('var(--c-muted)');
    expect(rule('warning').color).toBe('var(--c-warn)');
  });

  it('code text is the one quiet mono style, apart from prose', () => {
    expect(rule('code')['font-family']).toBe('var(--font-mono)');
    for (const role of ROLES.filter((r) => r !== 'code')) expect(rule(role)['font-family'], role).toBe('var(--font-display)');
    expect(rule('code').color).toBe('var(--c-muted)');
  });

  it('the two speaker colours are the theme\'s, the companion apart from the person', () => {
    const vars = cssVars(textCss());
    expect(vars['--color-speaker-companion']).toMatch(/^var\(--c-[\w-]+\)$/);
    expect(vars['--color-speaker-person']).toMatch(/^var\(--c-[\w-]+\)$/);
    expect(vars['--color-speaker-companion']).not.toBe(vars['--color-speaker-person']);
  });

  it('the token sheet carries them, so every page that imports it has the rules', () => {
    expect(read('../src/theme/tokens.css')).toMatch(/@import\s+"\.\/text\.css";/);
  });
});

describe('written down where a seat reads first', () => {
  it('the README names each role, its class and its use, before anything else', () => {
    const readme = read('../README.md');
    const at = readme.indexOf('## Text rules');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(readme.indexOf('## Run the gallery'));
    const section = readme.slice(at, readme.indexOf('\n## ', at + 1));
    for (const role of ROLES) expect(section, role).toContain(`type-${role}`);
  });
});
