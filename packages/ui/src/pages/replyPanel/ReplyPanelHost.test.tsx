import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReplyFilm } from './ReplyPanelHost.tsx';
import { REPLY_PANEL_WIDTH_PX, dragReplyPanel, placeReplyPanel, replyGripHit } from '../../presenter/replyPanel.ts';

/**
 * The reply film: the whole line at once, read as Markdown by the notebook's reader (never an HTML string), a drag
 * strip that takes the pointer pinned or not, in either mode, and a fade that only an unpinned line gets.
 */
vi.stubGlobal('window', { innerWidth: 1920, innerHeight: 1080 });

const film = (text: string, over: Partial<Parameters<typeof ReplyFilm>[0]> = {}) => renderToStaticMarkup(
  <ReplyFilm slot="live" text={text} pinned={false} fading={false} place={() => ({ left: 100, top: 100 })}
    onPin={vi.fn()} onMove={vi.fn()} onFaded={vi.fn()} report={vi.fn()} {...over} />,
);

const TABLE = [
  '| Name | Kind | Size |',
  '| --- | --- | --- |',
  '| Ember | dragon | small |',
  '| Ash | cat | tiny |',
  '| Kai | fox | medium |',
].join('\n');

it('a 3 by 3 Markdown table renders as a table, not as raw pipes', () => {
  const html = film(`Here you go:\n\n${TABLE}`);
  expect(html).toContain('<table');
  expect(html.match(/<tr/g)?.length).toBe(4);
  expect(html).toContain('Ember');
  expect(html).not.toContain('| Ember');
  expect(html).not.toContain('---');
});

it('a long line shows whole, every word, from the first render', () => {
  const words = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
  const html = film(words);
  expect(html).toContain('word0 ');
  expect(html).toContain('word119');
});

it('markup in a reply stays words: no element is made from it', () => {
  const html = film('<img src=x onerror=alert(1)> and <script>alert(1)</script>');
  expect(html).not.toContain('<img');
  expect(html).not.toContain('<script');
  expect(html).toContain('&lt;img');
});

it('the drag strip takes the pointer pinned or not; only a fading film lets go', () => {
  for (const pinned of [false, true]) {
    const html = film('hello', { pinned });
    expect(html).toContain('data-reply-grip');
    expect(html).toMatch(/data-reply-film="[a-z]+"[^>]*pointer-events:auto/);
    expect(html).toContain(pinned ? 'Pinned' : '>Pin<');
  }
  expect(film('hello', { fading: true })).toMatch(/opacity:0[^>]*pointer-events:none/);
});

it('a drag in follow mode moves the film from where it sat beside the head', () => {
  const stage = { w: 1920, h: 1080 };
  const size = { w: REPLY_PANEL_WIDTH_PX, h: 120 };
  const at = placeReplyPanel({ x: 900, y: 500 }, stage, size);
  const rect = { left: at.left, top: at.top, width: size.w, height: size.h };
  expect(replyGripHit(rect, at.left + 10, at.top + 10)).toBe(true);
  const moved = dragReplyPanel({ left: at.left, top: at.top, x: at.left + 10, y: at.top + 10 }, at.left + 210, at.top - 90, stage, size);
  expect(moved).toEqual({ left: at.left + 200, top: at.top - 100 });
});

it('the host never makes HTML from a reply and keeps the grip live in both modes', () => {
  const src = readFileSync(new URL('./ReplyPanelHost.tsx', import.meta.url), 'utf8');
  expect(src).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  expect(src).not.toMatch(/followed \? 'none'/);
  expect(src).toContain("from '../notebook/NoteMarkdown.tsx'");
});
