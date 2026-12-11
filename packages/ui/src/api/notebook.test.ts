/** The Notebook page's client: every write carries the panel header and a JSON body; nothing writes on a GET. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => `http://daemon${p}` }));
import {
  deleteNotebookFile, deleteNotebookFolder, dismissReminder, getNotebook, getNotebookFile, saveNotebookFile, setActiveNote, setAskBeforeKeeping,
} from './notebook.ts';

const calls: Array<{ url: string; init?: RequestInit }> = [];
beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

it('reads are plain GETs', async () => {
  await getNotebook();
  await getNotebookFile('games/zelda');
  expect(calls.map((c) => c.url)).toEqual(['http://daemon/api/notebook', 'http://daemon/api/notebook/file?path=games%2Fzelda']);
  for (const c of calls) expect(c.init?.method ?? 'GET').toBe('GET');
});

it('every write sends x-nakama-ui and a JSON body', async () => {
  await saveNotebookFile('games/zelda', 'text');
  await deleteNotebookFile('games/zelda');
  await deleteNotebookFolder('games');
  await setActiveNote(null);
  await setAskBeforeKeeping(false);
  await dismissReminder('reminders/pizza');
  expect(calls.map((c) => [c.init?.method, c.url])).toEqual([
    ['PUT', 'http://daemon/api/notebook/file'],
    ['DELETE', 'http://daemon/api/notebook/file'],
    ['DELETE', 'http://daemon/api/notebook/folder'],
    ['POST', 'http://daemon/api/notebook/active'],
    ['POST', 'http://daemon/api/notebook/ask'],
    ['POST', 'http://daemon/api/notebook/reminder/dismiss'],
  ]);
  for (const c of calls) {
    const headers = new Headers(c.init?.headers);
    expect(headers.get('x-nakama-ui')).toBe('1');
    expect(headers.get('content-type')).toBe('application/json');
    expect(() => JSON.parse(String(c.init?.body))).not.toThrow();
  }
  expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ path: 'games/zelda', text: 'text' });
});

it('a refusal comes back as an Error naming the reason', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'full' }), { status: 413 })));
  await expect(saveNotebookFile('a', 'x')).rejects.toThrow('full');
});
