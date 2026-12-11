import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./globals.css', import.meta.url), 'utf8');

describe('shared scrollbar theme', () => {
  it('keeps standard scrollbar properties out of engines with WebKit pseudo-elements', () => {
    const fallback = css.match(/@supports not selector\(::-webkit-scrollbar\)\s*\{([\s\S]*?)\n\}/)?.[0];
    expect(fallback).toBeDefined();
    expect(fallback).toContain('scrollbar-width: thin');
    expect(fallback).toContain('scrollbar-color: var(--c-muted) transparent');
    expect(fallback).toContain('scrollbar-color: var(--c-accent) transparent');
    expect(css.replace(fallback!, '')).not.toMatch(/scrollbar-(?:width|color)\s*:/);
  });

  it('covers both axes and all elements, including xterm, with a rounded token-only thumb', () => {
    expect(css).toMatch(/\*::-webkit-scrollbar-track,\s*\*::-webkit-scrollbar-corner\s*\{\s*background: transparent;/);
    expect(css).toMatch(/\*::-webkit-scrollbar\s*\{\s*width: 6px;\s*height: 6px;/);
    const thumb = css.match(/\*::-webkit-scrollbar-thumb\s*\{([^}]+)\}/)?.[1];
    expect(thumb).toContain('border-radius: 999px');
    expect(thumb).toContain('var(--c-muted)');
    expect(css).toMatch(/\*::-webkit-scrollbar-thumb:hover\s*\{\s*background: var\(--c-accent\)/);
    const block = css.slice(css.indexOf('/* Shared scrollbars'));
    expect(block).not.toMatch(/#[\da-f]{3,8}\b|(?:rgb|hsl)a?\(/i);
    expect(block).not.toMatch(/overflow\s*:|display\s*:|position\s*:/);
  });
});
