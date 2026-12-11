import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QuickMenuView } from './QuickMenu.tsx';
import { quickMenuRows } from './rows.ts';
import type { MenuSnap } from './menuModel.ts';

const walker = { energy: { idle: 'a', calm: 'b', lively: 'c', hyper: 'd' } };

function snap(over: Partial<MenuSnap> = {}): MenuSnap {
  return { open: true, x: 100, y: 80, line: null, sending: false, rows: quickMenuRows(walker), ...over };
}

it('the menu lists the actions and the energy levels, and shows a line when there is one', () => {
  const onPick = vi.fn();
  const html = renderToStaticMarkup(
    <QuickMenuView state={snap({ line: 'It needs a Brain before it can answer.' })} onPick={onPick} onClose={() => undefined} viewport={{ width: 800, height: 600 }} />,
  );
  expect(html).toContain('data-quick-menu=""');
  expect(html).toContain('Move left');
  expect(html).toContain('Do a trick');
  expect(html).not.toContain('Fly up');
  expect(html).not.toContain('Land');
  expect(html).toContain('Idle');
  expect(html).toContain('Hyper');
  expect(html).toContain('It needs a Brain before it can answer.');
  expect(html).not.toContain('energy-any');
});

it('a flier menu names Fly up and Land', () => {
  const flier = { locomotion: { flight: { forward: 'fly' } }, ...walker };
  const html = renderToStaticMarkup(
    <QuickMenuView state={snap({ rows: quickMenuRows(flier) })} onPick={() => undefined} onClose={() => undefined} viewport={{ width: 800, height: 600 }} />,
  );
  expect(html).toContain('Fly up');
  expect(html).toContain('Land');
});

it('the presenter puts a pick that did not go through on the reply panel, through the same line sink as a reply', async () => {
  const { readFileSync } = await import('node:fs');
  const page = readFileSync(new URL('../DesktopPresenter.tsx', import.meta.url), 'utf8');
  expect(page).toMatch(/onUndelivered=\{\(line\) => tellOnPanel\(replySink\.current, line\)\}/);
  const menu = readFileSync(new URL('./QuickMenu.tsx', import.meta.url), 'utf8');
  expect(menu).toMatch(/new QuickMenuModel\([^;]*undelivered\.current\?\.\(line\)/s);
});
