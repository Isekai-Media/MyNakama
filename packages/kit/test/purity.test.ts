/** The kit's laws, pinned: standalone (no @nakama/ import, nothing reaching outside packages/kit), components name
 *  roles and scale tokens only (no colour literal, no raw px, no Tailwind palette colour, no theme), and every
 *  component is exported and has a gallery page. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as kit from '../src/index.ts';
import { ENTRIES } from '../gallery/registry.tsx';

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === 'node_modules' || n === 'dist-gallery') return [];
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const source = (dir: string) => walk(join(KIT, dir)).filter((p) => /\.(tsx?|css)$/.test(p));
const components = walk(join(KIT, 'src/components')).filter((p) => /\.tsx?$/.test(p) && !p.endsWith('.test.tsx'));
const read = (p: string) => readFileSync(p, 'utf8');
const name = (p: string) => relative(KIT, p).split(sep).join('/');

describe('the kit is standalone', () => {
  const files = [...source('src'), ...source('gallery'), ...source('test'), join(KIT, 'package.json')];

  it('imports nothing from @nakama/ (no contracts, daemon or ui) and declares no workspace dependency', () => {
    for (const f of files) expect(read(f), name(f)).not.toMatch(/(?:from|import|@import|require)\s*\(?\s*['"]@nakama\//);
    const pkg = JSON.parse(read(join(KIT, 'package.json')));
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(JSON.stringify(pkg)).not.toContain('@nakama/contracts');
  });

  it('no relative import or @import leaves packages/kit', () => {
    const spec = /(?:from\s+|import\s*\(\s*|@import\s+|@source\s+|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
    for (const f of files.filter((p) => !p.endsWith('package.json'))) {
      for (const m of read(f).matchAll(spec)) {
        const target = resolve(dirname(f), m[1]!);
        expect(relative(KIT, target).startsWith('..'), `${name(f)} -> ${m[1]}`).toBe(false);
      }
    }
  });
});

describe('components use tokens only', () => {
  it('no hex, rgb or hsl literal anywhere under src/components', () => {
    for (const f of components) expect(read(f), name(f)).not.toMatch(/#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(/i);
  });

  it('no Tailwind palette colour, no white or black, no old nakama-* name', () => {
    const palette = /\b(?:bg|text|border|ring|from|to|via|fill|stroke|shadow|outline|divide|accent|decoration|placeholder|ring-offset)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)\b/;
    for (const f of components) {
      expect(read(f), name(f)).not.toMatch(palette);
      expect(read(f), name(f)).not.toMatch(/nakama-(?:bg|panel|border|text|muted|accent|ok|warn|err|info)/);
    }
  });

  it('no raw px, no arbitrary type size, borders only hair or strong, and no theme picked', () => {
    for (const f of components) {
      const src = read(f);
      expect(src, name(f)).not.toMatch(/\[[^\]]*\d+px[^\]]*\]/);
      expect(src, name(f)).not.toMatch(/\btext-(?:xs|sm|base|lg|xl|\dxl|\[)/);
      expect(src, name(f)).not.toMatch(/\bborder-(?:[3-9]|\d{2}|\[)/);
      expect(src, name(f)).not.toMatch(/data-theme|dataset\.theme/);
    }
  });

  it('each primitive that came from the app names its source in its first line', () => {
    for (const c of ['Btn', 'icons', 'StatusDot', 'Segmented', 'Collapsible', 'ProBadge']) {
      expect(read(join(KIT, `src/components/${c}.tsx`)).split('\n')[0]).toBe(
        `// From ui/src/components/${c}.tsx@8f73630, re-tokened. The app's original is deleted; this is the only one (SPEC.md, Primitives that came from the app).`,
      );
    }
  });
});

describe('every component is exported and shown', () => {
  const tsx = components.filter((p) => p.endsWith('.tsx'));

  it('every component file is exported from the index', () => {
    const index = read(join(KIT, 'src/index.ts'));
    for (const f of tsx) expect(index, name(f)).toContain(`./components/${f.split(sep).pop()}`);
  });

  it('every exported component has a gallery page, and the mocks come last in the order Overview, Personas, Streamer', () => {
    const shown = new Set(ENTRIES.flatMap((e) => e.kit ?? []));
    const exported = Object.entries(kit).filter(([k, v]) => typeof v === 'function' && /^[A-Z]/.test(k)).map(([k]) => k);
    for (const k of exported) expect(shown.has(k), k).toBe(true);
    expect(ENTRIES.slice(-3).map((e) => e.id)).toEqual(['mock-overview', 'mock-personas', 'mock-streamer']);
  });

  it('the mocks build only from the kit and the sample data', () => {
    for (const f of walk(join(KIT, 'gallery/mocks'))) {
      for (const m of read(f).matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        expect(['react', '../../src/index.ts', '../sample.ts', './parts.tsx'], `${name(f)} -> ${m[1]}`).toContain(m[1]);
      }
    }
  });
});
