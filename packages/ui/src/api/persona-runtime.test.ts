import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => `http://daemon.test${path}` }));
import { restartPersona, startPersona } from './persona-runtime.ts';

/** Slice 3: a refused start shows the daemon's plain reason, never a bare status code. */
afterEach(() => vi.unstubAllGlobals());
const refuse = (message: string) => vi.stubGlobal('fetch', vi.fn(async () =>
  new Response(JSON.stringify({ error: 'bad_request', message }), { status: 409, headers: { 'content-type': 'application/json' } })));

it('start says why it was refused', async () => {
  refuse('No supported AI CLI was found on this computer.');
  await expect(startPersona('tovar')).rejects.toThrow('No supported AI CLI was found on this computer.');
});

it('restart says why it was refused', async () => {
  refuse("Codex CLI is installed, but Nakama can't run a companion on it yet.");
  await expect(restartPersona('tovar')).rejects.toThrow("Codex CLI is installed, but Nakama can't run a companion on it yet.");
});

it('an error with no body still names the verb and status', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
  await expect(startPersona('tovar')).rejects.toThrow('start 500');
});
