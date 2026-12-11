/** index.html draws the start-up logo before any script, on the app's own pages only. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);

/** Runs index.html's inline script for a path; true when it marks the page for the logo. */
function shows(pathname: string): boolean {
  let marked = false;
  const documentElement = { setAttribute: (name: string) => { if (name === 'data-nakama-boot') marked = true; } };
  for (const code of inline) new Function('location', 'document', code)({ pathname }, { documentElement });
  return marked;
}

describe('the start-up logo in index.html', () => {
  it('is in the page itself, before the app`s root and its script', () => {
    const boot = html.indexOf('id="nakama-boot"'), root = html.indexOf('id="root"'), entry = html.indexOf('src="/src/main.tsx"');
    expect(boot).toBeGreaterThan(0);
    expect(boot).toBeLessThan(root);
    expect(root).toBeLessThan(entry);
    expect(html).toMatch(/id="nakama-boot__logo"[^>]*src="[^"]*brand\/NakamaLogo-small\.svg"/);
    expect(html).toContain('id="nakama-boot__say"');
  });

  it('is hidden unless the page is marked, so no surface shows it by default', () => {
    expect(html).toMatch(/#nakama-boot\s*\{\s*display:\s*none/);
  });

  it('shows on the app`s pages', () => {
    for (const p of ['/', '/settings', '/companions', '/personas/tovar', '/streamer']) expect(shows(p), p).toBe(true);
  });

  it('never on OBS, the desk window, the presenter, the talk box or the popped-out preview (transparent or chrome-less)', () => {
    for (const p of ['/overlay/avatar', '/overlay/chat', '/overlay/chat/desk', '/presenter/desktop', '/presenter/talk', '/companions/preview']) expect(shows(p), p).toBe(false);
  });

  it('its ground is the window`s colour (the kit`s dark --c-bg), so the hand-over has no flash', () => {
    const bg = /--c-bg:\s*(#[\da-f]{3,8})/i.exec(readFileSync(new URL('../../../kit/src/theme/themes/dark.css', import.meta.url), 'utf8'))![1]!.toLowerCase();
    const rule = /html\[data-nakama-boot\] #nakama-boot\s*\{([^}]*)\}/.exec(html)?.[1] ?? '';
    expect(rule.toLowerCase()).toContain(`background: ${bg}`);
    const conf = readFileSync(new URL('../../../../src-tauri/tauri.conf.json', import.meta.url), 'utf8');
    expect(conf.toLowerCase()).toContain(`"backgroundcolor": "${bg}"`);
  });

  it('stops moving when told (the stall) and for reduced motion', () => {
    expect(html).toMatch(/#nakama-boot\.is-still #nakama-boot__logo\s*\{\s*animation:\s*none/);
    expect(html).toMatch(/prefers-reduced-motion:\s*reduce\)\s*\{\s*#nakama-boot__logo\s*\{\s*animation:\s*none/);
  });
});
