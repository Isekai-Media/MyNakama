/**
 * The scene look, against a FAKE OBS WebSocket (v5) server on a random local port: never a real OBS.
 * One small JPEG of the program scene, on demand only, read-only requests only, every failure a named refusal.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';

// rm passes through to the real one; a test makes a call reject the way Windows does on a file still held open.
const fsMock = vi.hoisted(() => ({ failRm: null as null | ((path: string) => boolean) }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    rm: async (path: string, opts?: Parameters<typeof real.rm>[1]) => {
      if (fsMock.failRm?.(String(path))) throw Object.assign(new Error(`EBUSY: resource busy or locked, unlink '${path}'`), { code: 'EBUSY' });
      return real.rm(path, opts);
    },
  };
});

import { OBS_READ_ONLY_REQUESTS } from './obsReader.js';
import {
  SCENE_LOOK_JPEG_QUALITY, SCENE_LOOK_MAX_BYTES, SCENE_LOOK_MIN_INTERVAL_MS, SCENE_LOOK_WIDTH,
  SceneLooker, clearSavedLooks, withSavedLook, type SceneLook,
} from './sceneLook.js';

const sha = (s: string) => createHash('sha256').update(s).digest('base64');
/** A JPEG as far as a look can tell: the SOI marker, then filler. */
const jpeg = (size: number) => { const b = Buffer.alloc(size, 7); b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; return b; };

interface Sent { requestType: string; requestData?: Record<string, unknown> }
interface FakeObs { url: string; sent: Sent[]; connections: () => number; open: () => number; close: () => Promise<void> }

async function fakeObs(opts: {
  password?: string;
  scene?: unknown;
  image?: string | null;
  refuseShot?: boolean;
  /** Holds the screenshot answer until this resolves: OBS stalled while it renders. */
  stallShot?: Promise<void>;
} = {}): Promise<FakeObs> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, maxPayload: 4 * 1024 * 1024 });
  await new Promise<void>((r) => server.once('listening', () => r()));
  const sent: Sent[] = [];
  let connections = 0;
  server.on('connection', (ws: WebSocket) => {
    connections++;
    const challenge = randomBytes(8).toString('base64');
    const salt = randomBytes(8).toString('base64');
    const auth = opts.password ? { challenge, salt } : undefined;
    ws.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: '5.5.0', rpcVersion: 1, ...(auth ? { authentication: auth } : {}) } }));
    ws.on('message', async (raw) => {
      const msg = JSON.parse(String(raw)) as { op: number; d: Record<string, any> };
      if (msg.op === 1) {
        if (opts.password && msg.d.authentication !== sha(sha(opts.password + salt) + challenge)) return ws.close(4009, 'Authentication failed.');
        return ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      }
      if (msg.op !== 6) return;
      const { requestType, requestId, requestData } = msg.d;
      sent.push({ requestType, requestData });
      const reply = (ok: boolean, responseData?: unknown) =>
        ws.send(JSON.stringify({ op: 7, d: { requestType, requestId, requestStatus: { result: ok, code: ok ? 100 : 600 }, ...(responseData ? { responseData } : {}) } }));
      if (requestType === 'GetSceneList') {
        const scene = 'scene' in opts ? opts.scene : 'Gaming';
        return reply(true, { currentProgramSceneName: scene, scenes: [{ sceneName: 'Gaming' }] });
      }
      if (requestType === 'GetSourceScreenshot') {
        if (opts.stallShot) await opts.stallShot;
        if (ws.readyState !== ws.OPEN) return;
        if (opts.refuseShot) return reply(false);
        const image = opts.image === undefined ? `data:image/jpg;base64,${jpeg(2048).toString('base64')}` : opts.image;
        return reply(true, image === null ? {} : { imageData: image });
      }
      return reply(false);
    });
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${port}`, sent, connections: () => connections,
    open: () => [...server.clients].filter((c) => c.readyState === c.OPEN).length,
    close: () => new Promise((r) => { for (const c of server.clients) c.terminate(); server.close(() => r()); }),
  };
}

let obs: FakeObs | null = null;
const dirs: string[] = [];
afterEach(async () => {
  fsMock.failRm = null;
  await obs?.close(); obs = null;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.useRealTimers();
});
const looker = (o: FakeObs, extra: { password?: string | null; now?: () => number } = {}) =>
  new SceneLooker({ connection: () => ({ url: o.url, password: extra.password ?? null }), ...(extra.now ? { now: extra.now } : {}), timeoutMs: 1000 });
const okLook = (look: SceneLook) => { if (!look.ok) throw new Error(`refused: ${look.refusal}`); return look; };
const scratch = () => { const d = mkdtempSync(join(tmpdir(), 'nakama-scene-look-')); dirs.push(d); return d; };

describe('the reader request', () => {
  it('GetSourceScreenshot is on the read-only list, and only Get requests are', () => {
    expect(OBS_READ_ONLY_REQUESTS).toContain('GetSourceScreenshot');
    for (const r of OBS_READ_ONLY_REQUESTS) expect(r.startsWith('Get')).toBe(true);
  });
});

describe('a look', () => {
  it('reads the program scene, asks for one 768 px JPEG of it at the named quality, and closes', async () => {
    obs = await fakeObs();
    const look = okLook(await looker(obs).lookAtScene());
    expect(obs.sent.map((s) => s.requestType)).toEqual(['GetSceneList', 'GetSourceScreenshot']);
    expect(obs.sent[1]!.requestData).toEqual({ sourceName: 'Gaming', imageFormat: 'jpg', imageWidth: SCENE_LOOK_WIDTH, imageCompressionQuality: SCENE_LOOK_JPEG_QUALITY });
    expect(SCENE_LOOK_WIDTH).toBe(768);
    expect(look.scene).toBe('Gaming');
    expect(look.mime).toBe('image/jpeg');
    expect(look.bytes).toBe(2048);
    expect(Buffer.from(look.image).equals(jpeg(2048))).toBe(true);
    for (const s of obs.sent) expect(OBS_READ_ONLY_REQUESTS).toContain(s.requestType);
    await vi.waitFor(() => expect(obs!.open()).toBe(0));
  });

  it('answers the password challenge from the same connection the observer uses', async () => {
    obs = await fakeObs({ password: 'hunter2' });
    expect((await looker(obs, { password: 'hunter2' }).lookAtScene()).ok).toBe(true);
  });

  it('never carries the bytes when the result is serialised or logged', async () => {
    obs = await fakeObs();
    const look = okLook(await looker(obs).lookAtScene());
    const text = JSON.stringify(look);
    expect(text).not.toContain(jpeg(2048).toString('base64').slice(0, 40));
    expect(Object.keys(look)).not.toContain('image');
    expect(text.length).toBeLessThan(200);
  });
});

describe('on demand only', () => {
  it('building a looker connects to nothing, and no timer ever does', async () => {
    obs = await fakeObs();
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    looker(obs);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 50));
    expect(obs.connections()).toBe(0);
  });

  it('a second look inside the rate cap is too-soon and says when; after the cap it runs', async () => {
    obs = await fakeObs();
    let t = 1_000_000;
    const l = looker(obs, { now: () => t });
    expect((await l.lookAtScene()).ok).toBe(true);
    t += 2000;
    expect(await l.lookAtScene()).toEqual({ ok: false, refusal: 'too-soon', retryInMs: SCENE_LOOK_MIN_INTERVAL_MS - 2000 });
    expect(obs.connections()).toBe(1);
    t += SCENE_LOOK_MIN_INTERVAL_MS;
    expect((await l.lookAtScene()).ok).toBe(true);
  });

  it('a look still open keeps a second one out past the slot: OBS stalls 6 s, a call at +5 s opens no second socket', async () => {
    let release!: () => void;
    obs = await fakeObs({ stallShot: new Promise<void>((r) => { release = r; }) });
    let t = 7_000_000;
    const l = new SceneLooker({ connection: () => ({ url: obs!.url, password: null }), now: () => t, timeoutMs: 10_000 });
    const first = l.lookAtScene();
    await vi.waitFor(() => expect(obs!.sent.map((s) => s.requestType)).toEqual(['GetSceneList', 'GetSourceScreenshot']));
    t += 5_000; // the slot is spent; the first look is still waiting on OBS
    expect(await l.lookAtScene()).toEqual({ ok: false, refusal: 'too-soon' });
    expect(obs.connections()).toBe(1);
    t += 1_000; // OBS answers at +6 s
    release();
    expect((await first).ok).toBe(true);
    t += SCENE_LOOK_MIN_INTERVAL_MS;
    expect((await l.lookAtScene()).ok).toBe(true);
    expect(obs.connections()).toBe(2);
  });

  it('a refused look still uses up the slot, and two looks at once never both reach OBS', async () => {
    obs = await fakeObs({ refuseShot: true });
    const t = 5_000_000;
    const l = looker(obs, { now: () => t });
    const [a, b] = await Promise.all([l.lookAtScene(), l.lookAtScene()]);
    expect([a, b].map((x) => (x.ok ? 'ok' : x.refusal)).sort()).toEqual(['refused', 'too-soon']);
    expect(obs.connections()).toBe(1);
  });
});

describe('named refusals, never a throw', () => {
  it('OBS not running is not-connected', async () => {
    obs = await fakeObs();
    const url = obs.url;
    await obs.close(); obs = null;
    const look = await new SceneLooker({ connection: () => ({ url, password: null }), timeoutMs: 500 }).lookAtScene();
    expect(look).toEqual({ ok: false, refusal: 'not-connected' });
  });

  it('a password OBS asks for and we lack is password-needed; a wrong one is password-wrong', async () => {
    obs = await fakeObs({ password: 'hunter2' });
    expect(await looker(obs).lookAtScene()).toEqual({ ok: false, refusal: 'password-needed' });
    const t = 9_000_000;
    expect(await looker(obs, { password: 'nope', now: () => t }).lookAtScene()).toEqual({ ok: false, refusal: 'password-wrong' });
  });

  it('no program scene is no-program-scene, and no screenshot is asked for', async () => {
    obs = await fakeObs({ scene: '' });
    expect(await looker(obs).lookAtScene()).toEqual({ ok: false, refusal: 'no-program-scene' });
    expect(obs.sent.map((s) => s.requestType)).toEqual(['GetSceneList']);
  });

  it('OBS refusing the screenshot is refused', async () => {
    obs = await fakeObs({ refuseShot: true });
    expect(await looker(obs).lookAtScene()).toEqual({ ok: false, refusal: 'refused' });
  });

  it('an answer that is not a JPEG is bad-image', async () => {
    for (const image of [null, 'not a data uri', `data:image/png;base64,${Buffer.from('\x89PNG....').toString('base64')}`, `data:image/jpg;base64,${Buffer.from('plain text, no jpeg').toString('base64')}`]) {
      obs = await fakeObs({ image });
      expect(await looker(obs).lookAtScene()).toEqual({ ok: false, refusal: 'bad-image' });
      await obs.close(); obs = null;
    }
  });

  it('a JPEG over the size cap is too-large', async () => {
    obs = await fakeObs({ image: `data:image/jpg;base64,${jpeg(SCENE_LOOK_MAX_BYTES + 1).toString('base64')}` });
    expect(await looker(obs).lookAtScene()).toEqual({ ok: false, refusal: 'too-large' });
  });
});

describe('a saved look is cleaned up', () => {
  it('withSavedLook writes the bytes, hands over the path, and deletes the file after', async () => {
    obs = await fakeObs();
    const look = okLook(await looker(obs).lookAtScene());
    const dir = scratch();
    let seen = '';
    const out = await withSavedLook(look, dir, async (path) => {
      seen = path;
      expect(path.startsWith(dir)).toBe(true);
      expect(readFileSync(path).equals(jpeg(2048))).toBe(true);
      return 'described';
    });
    expect(out).toBe('described');
    expect(existsSync(seen)).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('keep is handed the picture after use settles (described or failed), and nothing is left in the look folder', async () => {
    obs = await fakeObs();
    const look = okLook(await looker(obs).lookAtScene());
    const dir = scratch();
    const home = scratch();
    const order: string[] = [];
    const keep = async (path: string) => { order.push('keep'); renameSync(path, join(home, `kept-${order.length}.jpg`)); };
    await expect(withSavedLook(look, dir, async () => { order.push('use'); return 'described'; }, keep)).resolves.toBe('described');
    await expect(withSavedLook(look, dir, async () => { order.push('use'); throw new Error('describer failed'); }, keep)).rejects.toThrow('describer failed');
    expect(order).toEqual(['use', 'keep', 'use', 'keep']);
    expect(readdirSync(dir)).toEqual([]);
    expect(readdirSync(home).length).toBe(2);
    expect(readFileSync(join(home, 'kept-2.jpg')).equals(jpeg(2048))).toBe(true);
  });

  it('a keep that throws still leaves no picture behind and keeps the use result', async () => {
    obs = await fakeObs();
    const look = okLook(await looker(obs).lookAtScene());
    const dir = scratch();
    await expect(withSavedLook(look, dir, async () => 'described', async () => { throw new Error('move failed'); })).resolves.toBe('described');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('the file is deleted when the use throws too', async () => {
    obs = await fakeObs();
    const look = okLook(await looker(obs).lookAtScene());
    const dir = scratch();
    await expect(withSavedLook(look, dir, async () => { throw new Error('describer failed'); })).rejects.toThrow('describer failed');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a file that cannot be removed (EBUSY) keeps the use result or its error; the boot sweep takes it next time', async () => {
    obs = await fakeObs();
    const look = okLook(await looker(obs).lookAtScene());
    const dir = scratch();
    fsMock.failRm = (p) => p.includes('scene-look-');
    await expect(withSavedLook(look, dir, async () => 'described')).resolves.toBe('described');
    await expect(withSavedLook(look, dir, async () => { throw new Error('describer failed'); })).rejects.toThrow('describer failed');
    fsMock.failRm = null;
    expect(await clearSavedLooks(dir)).toBe(2);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('one stuck file does not make the boot sweep throw; it counts only what it removed', async () => {
    const dir = scratch();
    writeFileSync(join(dir, 'scene-look-a.jpg'), 'x');
    writeFileSync(join(dir, 'scene-look-stuck.jpg'), 'x');
    fsMock.failRm = (p) => p.endsWith('scene-look-stuck.jpg');
    await expect(clearSavedLooks(dir)).resolves.toBe(1);
    expect(readdirSync(dir)).toEqual(['scene-look-stuck.jpg']);
  });

  it('the boot sweep removes left-over looks only', async () => {
    const dir = scratch();
    writeFileSync(join(dir, 'scene-look-a.jpg'), 'x');
    writeFileSync(join(dir, 'scene-look-b.jpg'), 'x');
    writeFileSync(join(dir, 'keep.txt'), 'x');
    expect(await clearSavedLooks(dir)).toBe(2);
    expect(readdirSync(dir)).toEqual(['keep.txt']);
    expect(await clearSavedLooks(join(dir, 'absent'))).toBe(0);
  });
});
