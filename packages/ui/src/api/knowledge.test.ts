/** The knowledge root's client (KR2 on the daemon's KR1 routes): the status, a path change with its mode, a refusal with
 *  its message and the folder to offer instead, and Reveal, which sends no path at all. */
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
import { KnowledgeRefusal, changeKnowledgeRoot, getKnowledge, revealKnowledge } from './knowledge.ts';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
afterEach(() => fetchMock.mockReset());
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

it('reads the status', async () => {
  fetchMock.mockResolvedValue(reply(200, { root: 'C:\\Users\\x\\Documents\\Nakama', isDefault: true, notes: 3, bytes: 900 }));
  expect(await getKnowledge()).toMatchObject({ notes: 3, isDefault: true });
  expect(fetchMock.mock.calls[0]![0]).toBe('/api/knowledge');
});

it.each(['move', 'copy', 'fresh'] as const)('a path change posts the path and the %s mode', async (mode) => {
  fetchMock.mockResolvedValue(reply(200, { ok: true, mode, root: 'D:\\Notes', copied: 2, flags: [] }));
  await changeKnowledgeRoot('D:\\Notes', mode);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe('/api/knowledge/root');
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body)).toEqual({ path: 'D:\\Notes', mode });
});

it('the default is posted as null', async () => {
  fetchMock.mockResolvedValue(reply(200, { ok: true }));
  await changeKnowledgeRoot(null, 'copy');
  expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ path: null, mode: 'copy' });
});

it('a refusal carries the daemon\u2019s message, its code and the folder it offers', async () => {
  fetchMock.mockResolvedValue(reply(400, { error: 'refused', code: 'not_empty', message: 'the folder already holds other files', suggest: 'D:\\Notes\\Nakama' }));
  const err = await changeKnowledgeRoot('D:\\Notes', 'copy').catch((e: unknown) => e);
  expect(err).toBeInstanceOf(KnowledgeRefusal);
  expect(err).toMatchObject({ message: 'the folder already holds other files', code: 'not_empty', suggest: 'D:\\Notes\\Nakama' });
});

it('Reveal posts with NO path: no body at all', async () => {
  fetchMock.mockResolvedValue(reply(200, { ok: true }));
  await revealKnowledge();
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe('/api/knowledge/reveal');
  expect(init.method).toBe('POST');
  expect(init.body).toBeUndefined();
});
