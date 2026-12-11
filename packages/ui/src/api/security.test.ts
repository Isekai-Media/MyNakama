/** The Safety client on a daemon without the security routes (any build before the composition commit): a 404 on the
 *  config GET is the honest state "the layer is not in this daemon", never an error; any other failure stays an error;
 *  a 404 on the log is simply nothing to show. */
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
import { getSecurityLog, loadSecurityConfig } from './security.ts';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
afterEach(() => fetchMock.mockReset());
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });

it('a 404 on the config GET is the layer missing from this daemon, not an error', async () => {
  fetchMock.mockResolvedValue(reply(404, { error: 'overlay file unavailable' }));
  expect(await loadSecurityConfig()).toEqual({ kind: 'inactive_no_route' });
  expect(fetchMock.mock.calls[0]![0]).toBe('/api/security/config');
});

it('a 500 on the config GET is still an error', async () => {
  fetchMock.mockResolvedValue(reply(500, { message: 'boom' }));
  await expect(loadSecurityConfig()).rejects.toThrow('boom');
});

it('a 200 with active false is read as today, unchanged', async () => {
  const view = { config: {}, defaults: {}, options: {}, caps: {}, channels: ['chat'], active: false };
  fetchMock.mockResolvedValue(reply(200, view));
  expect(await loadSecurityConfig()).toEqual({ kind: 'ready', view });
});

it('a 404 on the log is nothing to show, with no error; a 500 is still an error', async () => {
  fetchMock.mockResolvedValue(reply(404, { error: 'overlay file unavailable' }));
  expect(await getSecurityLog()).toEqual({ active: false, entries: [], held: [] });
  fetchMock.mockResolvedValue(reply(500, { message: 'log broke' }));
  await expect(getSecurityLog()).rejects.toThrow('log broke');
});
