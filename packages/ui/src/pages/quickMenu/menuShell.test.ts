import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const files = ['menuShell.ts', 'facts.ts', 'menuModel.ts', 'rows.ts', 'QuickMenu.tsx', 'rightClick.ts'].map((name) =>
  readFileSync(new URL(name, import.meta.url), 'utf8'));

it('the menu holds no token and invokes only the two presenter menu commands', () => {
  for (const src of files) expect(src).not.toMatch(/panel_token|sign_moderation|panelToken|panelProof/);
  const shell = files[0]!;
  expect([...shell.matchAll(/invoke(?:<[^>]*>)?\('([a-z_]+)'/g)].map((match) => match[1]).sort())
    .toEqual(['presenter_menu_can_send', 'presenter_menu_send']);
  expect(shell).not.toMatch(/talk_send|talk_can_send/);
});

it('the menu writes nothing itself: no post, no method, no body', () => {
  for (const src of files) {
    expect(src).not.toMatch(/method\s*:|body\s*:\s*JSON|postConverse|\/api\/avatar\/converse/);
  }
});
