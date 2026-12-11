/**
 * The read-only OBS check, against a FAKE OBS WebSocket (v5) server on a random local port: never a
 * real OBS. It finds our overlay among the Browser Sources, says plainly why it can't, never asks OBS
 * to change anything, and never logs the password.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { OBS_READ_ONLY_REQUESTS, ObsReader, checkObs, isOurOverlay, overlayOfSource } from './obsReader.js';

const OVERLAY = 'http://127.0.0.1:3737/overlay/avatar';
const sha = (s: string) => createHash('sha256').update(s).digest('base64');

interface FakeObs {
  url: string;
  requests: string[];
  close: () => Promise<void>;
}

/** A tiny OBS WebSocket 5 server: Hello (with auth when a password is set), Identify, and read requests. */
async function fakeObs(opts: { password?: string; failSettings?: string; inputs: Array<{ name: string; kind: string; url?: string }> }): Promise<FakeObs> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((r) => server.once('listening', () => r()));
  const requests: string[] = [];
  server.on('connection', (ws: WebSocket) => {
    const challenge = randomBytes(8).toString('base64');
    const salt = randomBytes(8).toString('base64');
    const auth = opts.password ? { challenge, salt } : undefined;
    ws.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: '5.5.0', rpcVersion: 1, ...(auth ? { authentication: auth } : {}) } }));
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as { op: number; d: Record<string, any> };
      if (msg.op === 1) {
        if (opts.password && msg.d.authentication !== sha(sha(opts.password + salt) + challenge)) return ws.close(4009, 'Authentication failed.');
        return ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      }
      if (msg.op !== 6) return;
      const { requestType, requestId, requestData } = msg.d;
      requests.push(requestType);
      const reply = (ok: boolean, responseData?: unknown) =>
        ws.send(JSON.stringify({ op: 7, d: { requestType, requestId, requestStatus: { result: ok, code: ok ? 100 : 204 }, ...(responseData ? { responseData } : {}) } }));
      if (requestType === 'GetInputList') {
        const inputs = opts.inputs.filter((i) => !requestData?.inputKind || i.kind === requestData.inputKind).map((i) => ({ inputName: i.name, inputKind: i.kind, inputUuid: i.name }));
        return reply(true, { inputs });
      }
      if (requestType === 'GetInputSettings') {
        if (requestData?.inputName === opts.failSettings) return reply(false);
        const input = opts.inputs.find((i) => i.name === requestData?.inputName);
        return input ? reply(true, { inputKind: input.kind, inputSettings: { url: input.url } }) : reply(false);
      }
      if (requestType === 'GetVersion') return reply(true, { obsVersion: '31.0.0' });
      return reply(false);
    });
  });
  const { port } = server.address() as AddressInfo;
  return { url: `ws://127.0.0.1:${port}`, requests, close: () => new Promise((r) => server.close(() => r())) };
}

let obs: FakeObs | null = null;
beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true }))));
afterEach(async () => { await obs?.close(); obs = null; vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe('our overlay among the sources', () => {
  it('the same page on this daemon counts, whatever the query; anything else does not', () => {
    expect(isOurOverlay('http://127.0.0.1:3737/overlay/avatar?persona=p&world=obs_stage_wood', OVERLAY)).toBe(true);
    expect(isOurOverlay('http://localhost:3737/overlay/avatar', OVERLAY)).toBe(true);
    expect(isOurOverlay('http://127.0.0.1:3737/overlay/chat', OVERLAY)).toBe(false);
    expect(isOurOverlay('http://127.0.0.1:9999/overlay/avatar', OVERLAY)).toBe(false);
    expect(isOurOverlay('https://example.com/overlay/avatar', OVERLAY)).toBe(false);
    expect(isOurOverlay(undefined, OVERLAY)).toBe(false);
  });
});

describe('checkObs', () => {
  it('returns overlay addresses and whether they answer, including a stale local port, without fetching outside URLs or following redirects', async () => {
    const stale = 'http://localhost:1421/overlay/chat';
    const fetcher = vi.mocked(fetch).mockImplementation(async (url) => {
      if (String(url) === stale) throw new Error('refused');
      return { ok: true } as Response;
    });
    obs = await fakeObs({ inputs: [
      { name: 'Companion', kind: 'browser_source', url: OVERLAY },
      { name: 'Chat', kind: 'browser_source', url: stale },
      { name: 'Outside', kind: 'browser_source', url: 'https://example.com/overlay/chat' },
      { name: 'Other local page', kind: 'browser_source', url: 'http://localhost:9999/delete' },
      { name: 'Credentials', kind: 'browser_source', url: 'http://user:pw@127.0.0.1:3737/overlay/chat' },
      { name: 'IP suffix', kind: 'browser_source', url: 'http://127.0.0.1.evil.example/overlay/chat' },
      { name: 'Host suffix', kind: 'browser_source', url: 'http://localhost.evil.example/overlay/chat' },
      { name: 'HTTPS', kind: 'browser_source', url: 'https://127.0.0.1:3737/overlay/chat' },
    ] });
    const result = await checkObs({ url: obs.url, password: null, overlayUrl: OVERLAY });
    expect(result).toMatchObject({ overlaySources: [
      { name: 'Companion', url: OVERLAY, answers: true },
      { name: 'Chat', url: stale, answers: false },
    ] });
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [, init] of fetcher.mock.calls) expect(init).toMatchObject({ method: 'HEAD', redirect: 'error', signal: expect.any(AbortSignal) });
  });
  it.each([true, false])('omits overlay facts after one failed input read, preserving the setup state (found=%s)', async found => {
    obs = await fakeObs({ failSettings: 'Unreadable', inputs: [
      { name: 'Readable', kind: 'browser_source', url: found ? OVERLAY : 'https://example.com/' },
      { name: 'Unreadable', kind: 'browser_source', url: OVERLAY },
    ] });
    const result = await checkObs({ url: obs.url, password: null, overlayUrl: OVERLAY });
    expect(result.state).toBe(found ? 'found' : 'missing');
    if (found) expect(result).toMatchObject({ sources: ['Readable'] });
    expect(result).not.toHaveProperty('overlaySources');
  });
  it('finds the Browser Source showing our overlay', async () => {
    obs = await fakeObs({ inputs: [
      { name: 'Webcam', kind: 'dshow_input' },
      { name: 'Alerts', kind: 'browser_source', url: 'https://streamlabs.com/alert-box' },
      { name: 'Nakama', kind: 'browser_source', url: `${OVERLAY}?persona=p` },
    ] });
    expect(await checkObs({ url: obs.url, password: null, overlayUrl: OVERLAY })).toMatchObject({ state: 'found', sources: ['Nakama'] });
  });

  it('none of ours yet', async () => {
    obs = await fakeObs({ inputs: [{ name: 'Alerts', kind: 'browser_source', url: 'https://example.com/' }] });
    expect(await checkObs({ url: obs.url, password: null, overlayUrl: OVERLAY })).toMatchObject({ state: 'missing', overlaySources: [] });
  });

  it('a password: needed, wrong, or right', async () => {
    obs = await fakeObs({ password: 's3cret-pass', inputs: [{ name: 'Nakama', kind: 'browser_source', url: OVERLAY }] });
    expect(await checkObs({ url: obs.url, password: null, overlayUrl: OVERLAY })).toEqual({ state: 'password-needed' });
    expect(await checkObs({ url: obs.url, password: 'nope', overlayUrl: OVERLAY })).toEqual({ state: 'password-wrong' });
    expect(await checkObs({ url: obs.url, password: 's3cret-pass', overlayUrl: OVERLAY })).toMatchObject({ state: 'found', sources: ['Nakama'] });
  });

  it('nothing listening: unreachable, never a throw', async () => {
    const closed = await fakeObs({ inputs: [] });
    const url = closed.url;
    await closed.close();
    expect(await checkObs({ url, password: null, overlayUrl: OVERLAY, timeoutMs: 1500 })).toEqual({ state: 'unreachable' });
  });
});

describe('read only', () => {
  it('a check asks OBS only read requests', async () => {
    obs = await fakeObs({ inputs: [{ name: 'Nakama', kind: 'browser_source', url: OVERLAY }] });
    await checkObs({ url: obs.url, password: null, overlayUrl: OVERLAY });
    expect(obs.requests.length).toBeGreaterThan(0);
    for (const r of obs.requests) expect(OBS_READ_ONLY_REQUESTS).toContain(r);
  });

  it('anything that would change OBS is refused before it is sent', async () => {
    obs = await fakeObs({ inputs: [] });
    const reader = await ObsReader.connect({ url: obs.url, password: null });
    try {
      for (const write of ['SetCurrentProgramScene', 'CreateInput', 'SetInputSettings', 'RemoveInput', 'SetInputName', 'CreateScene']) {
        await expect(reader.request(write as never, {})).rejects.toThrow(/read-only/);
      }
    } finally {
      reader.close();
    }
    expect(obs.requests).toEqual([]);
  });

  it('the password is never logged', async () => {
    obs = await fakeObs({ password: 'never-in-a-log', inputs: [] });
    await checkObs({ url: obs.url, password: 'never-in-a-log', overlayUrl: OVERLAY });
    await checkObs({ url: obs.url, password: 'wrong-but-secret', overlayUrl: OVERLAY });
    const logged = JSON.stringify(Object.values(log).flatMap((fn) => fn.mock.calls));
    expect(logged).not.toContain('never-in-a-log');
    expect(logged).not.toContain('wrong-but-secret');
  });
});

it('overlayOfSource names a Nakama overlay by its exact page on this daemon, and nothing else', () => {
  const BASE = 'http://127.0.0.1:3737';
  expect(overlayOfSource('http://127.0.0.1:3737/overlay/chat?size=compact', BASE)).toBe('chat');
  expect(overlayOfSource('http://localhost:3737/overlay/chat/', BASE)).toBe('chat');
  expect(overlayOfSource('http://[::1]:3737/overlay/avatar?persona=p', BASE)).toBe('companion');
  for (const url of [
    'http://127.0.0.1:3737/overlay/chat/desk', 'http://127.0.0.1:3737/overlay/chat/settings',
    'http://127.0.0.1:9999/overlay/chat', 'https://127.0.0.1:3737/overlay/chat', 'http://example.com:3737/overlay/chat',
    'http://user:pw@127.0.0.1:3737/overlay/chat', 'file:///C:/overlay/chat', 'not a url', '',
  ]) expect(overlayOfSource(url, BASE)).toBeUndefined();
  for (const v of [undefined, null, 3, {}]) expect(overlayOfSource(v, BASE)).toBeUndefined();
});
