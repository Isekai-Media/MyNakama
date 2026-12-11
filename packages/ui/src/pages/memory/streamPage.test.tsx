/** Memory slice R4, the page's side: one button on a stream writes its transcript page, and says where it went. */
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeStreamPage } from '../../api/record.ts';
import { StreamPageView } from './StreamPage.tsx';
import { PAGE_FAILED, PAGE_SAFE_TO_DELETE, WRITE_PAGE, pageWrittenLine } from './memoryView.ts';

vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => `http://daemon.test${path}` }));

afterEach(() => { vi.unstubAllGlobals(); });

it('a stream shows one button to write its page', () => {
  const html = renderToStaticMarkup(<StreamPageView state={{ busy: false }} onWrite={() => undefined} />);
  expect(html.match(/<button/g)).toHaveLength(1);
  expect(html).toContain(WRITE_PAGE);
  expect(html).not.toContain('disabled=""');
});

it('while it is being written the button is off', () => {
  expect(renderToStaticMarkup(<StreamPageView state={{ busy: true }} onWrite={() => undefined} />)).toContain('disabled=""');
});

it('once written it says where the page is, as plain text, and that it is safe to delete', () => {
  const path = 'C:\\Users\\<b>x</b>\\Nakama\\streams\\2026-11-12-stream-3.md';
  const html = renderToStaticMarkup(<StreamPageView state={{ busy: false, written: { path, lines: 12 } }} onWrite={() => undefined} />);
  expect(pageWrittenLine({ path, lines: 12 })).toContain(path);
  expect(pageWrittenLine({ path, lines: 12 })).toContain('12 lines');
  expect(pageWrittenLine({ path, lines: 1 })).toContain('1 line,');
  expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
  expect(html).not.toContain('<b>');
  expect(html).not.toMatch(/<a[\s>]|href=/);
  expect(html).toContain(PAGE_SAFE_TO_DELETE);
});

it('a failed write says so', () => {
  const html = renderToStaticMarkup(<StreamPageView state={{ busy: false, failed: true }} onWrite={() => undefined} />);
  expect(html).toContain('role="alert"');
  expect(html).toContain(PAGE_FAILED);
});

it("the request names the stream by its own number and sends no path", async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, path: 'P', lines: 2 }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  expect(await writeStreamPage(3)).toEqual({ ok: true, path: 'P', lines: 2 });
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toMatch(/\/api\/record\/sessions\/3\/page$/);
  expect(init.method).toBe('POST');
  expect(init.body).toBeUndefined();
});

it('the button is on a real stream only, never on the lines said outside a stream', () => {
  const page = readFileSync(fileURLToPath(new URL('./StreamsTab.tsx', import.meta.url)), 'utf8');
  expect(page).toContain('open.id === NO_STREAM ? undefined : <StreamPageButton id={open.id} />');
});
