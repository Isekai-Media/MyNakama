/** Set up streamer mode from Settings: the trial's three calls and the plain sentence of a failed test. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => `http://daemon${p}` }));
import { finishSetupTrial, leaveSetupTrial, openSetupTrial } from './streamerSetup.ts';

const calls: Array<{ url: string; method?: string }> = [];
let answer: { status: number; body: unknown } = { status: 200, body: { open: true, setUp: false, passed: [] } };
beforeEach(() => {
  calls.length = 0;
  answer = { status: 200, body: { open: true, setUp: false, passed: [] } };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method });
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

it('opens, finishes and leaves the trial on its own routes', async () => {
  expect(await openSetupTrial()).toEqual({ open: true, setUp: false, passed: [] });
  answer.body = { open: false, setUp: true, passed: ['chat'] };
  expect(await finishSetupTrial()).toEqual({ open: false, setUp: true, passed: ['chat'] });
  await leaveSetupTrial();
  expect(calls).toEqual([
    { url: 'http://daemon/api/streamer-setup/trial', method: 'POST' },
    { url: 'http://daemon/api/streamer-setup/trial/finish', method: 'POST' },
    { url: 'http://daemon/api/streamer-setup/trial', method: 'DELETE' },
  ]);
});

it('a failed test comes back as the daemon plain sentence', async () => {
  answer = { status: 409, body: { error: 'test_not_passed', message: 'Nothing connected yet.', open: false, setUp: false, passed: [] } };
  await expect(finishSetupTrial()).rejects.toThrow('Nothing connected yet.');
});
