import { afterEach, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import type { AddressInfo } from 'node:net';
import { ObsScenes } from './sceneSubscription.js';
import { OBS_INPUTS_SUBSCRIPTION, OBS_OUTPUTS_SUBSCRIPTION, OBS_READ_ONLY_REQUESTS, OBS_SCENE_ITEMS_SUBSCRIPTION, OBS_SCENE_ITEM_TRANSFORM_SUBSCRIPTION, OBS_SCENES_SUBSCRIPTION, ObsReader } from './obsReader.js';

/** What the observer may ask OBS: the scene list, the heartbeat, the two outputs, and a scene's sources. */
const READS = ['GetSceneList', 'GetVersion', 'GetStreamStatus', 'GetRecordStatus', 'GetVideoSettings', 'GetSceneItemList'];
const owned: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const stop of owned.reverse()) await stop(); owned.length = 0; vi.restoreAllMocks(); vi.useRealTimers(); });

async function mockObs(hold = false, holdHeartbeat = false, auth = false) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => server.once('listening', resolve));
  owned.push(() => new Promise<void>(resolve => { for (const ws of server.clients) ws.terminate(); server.close(() => resolve()); }));
  const sent: any[] = [];
  let reply: (() => void) | undefined;
  const replies: Array<(data?: unknown) => void> = [];
  let connections = 0;
  let rejectPassword = auth;
  const outputs = { stream: false, record: false };
  // Each scene's items as obs-websocket 5 lists them; a scene absent here is refused, as OBS refuses an unknown scene.
  const items: Record<string, unknown[]> = { BRB: [], Gaming: [] };
  const STATUS: Record<string, (data?: any) => unknown> = { GetStreamStatus: () => ({ outputActive: outputs.stream }), GetRecordStatus: () => ({ outputActive: outputs.record }),
    GetVideoSettings: () => ({ baseWidth: 1920, baseHeight: 1080, outputWidth: 1280, outputHeight: 720 }), GetSceneItemList: data => ({ sceneItems: items[data?.sceneName] }) };
  server.on('connection', ws => {
    connections++;
    ws.send(JSON.stringify({ op: 0, d: { rpcVersion: 1, ...(rejectPassword ? { authentication: { challenge: 'fixture', salt: 'fixture' } } : {}) } }));
    ws.on('message', raw => {
      const msg = JSON.parse(String(raw)); sent.push(msg);
      if (msg.op === 1) { if (rejectPassword) ws.close(4009); else ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } })); }
      if (msg.op === 6) {
        if (holdHeartbeat && msg.d.requestType === 'GetVersion') return;
        if (msg.d.requestType === 'GetSceneItemList' && !items[msg.d.requestData?.sceneName]) {
          ws.send(JSON.stringify({ op: 7, d: { requestId: msg.d.requestId, requestStatus: { result: false, code: 600 } } })); return;
        }
        const respond = (data?: unknown) => ws.send(JSON.stringify({ op: 7, d: { requestId: msg.d.requestId, requestStatus: { result: true }, responseData: data ?? (msg.d.requestType === 'GetSceneList' ? { currentProgramSceneName: 'BRB', scenes: [{ sceneName: 'BRB' }, { sceneName: 'Gaming' }] } : STATUS[msg.d.requestType]?.(msg.d.requestData) ?? {}) } }));
        if (hold && msg.d.requestType === 'GetSceneList') { reply = respond; replies.push(respond); } else respond();
      }
    });
  });
  const emit = (name: string) => { for (const ws of server.clients) ws.send(JSON.stringify({ op: 5, d: { eventType: 'CurrentProgramSceneChanged', eventData: { sceneName: name } } })); };
  const event = (eventType: string, eventData: unknown) => { for (const ws of server.clients) ws.send(JSON.stringify({ op: 5, d: { eventType, eventData } })); };
  return { server, sent, emit, event, outputs, replies, items, connections: () => connections, acceptPassword: () => { rejectPassword = false; }, release: () => reply?.(), url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
function service(url: string, extra: Record<string, unknown> = {}) {
  const publish = vi.fn(), logUnmapped = vi.fn(), password = vi.fn(() => null);
  const svc = new ObsScenes({ connection: () => ({ url, password: password() }), mapping: () => ({ BRB: 'idle-away', Gaming: 'watching-game' }), publish, logUnmapped, retryMs: 20, timeoutMs: 80, heartbeatMs: 1000, ...extra });
  owned.push(() => svc.stop()); svc.start();
  return { svc, publish, logUnmapped, password };
}
it('subscribes read-only, reads current scene, maps events and logs an unmapped name only once', async () => {
  const obs = await mockObs(), { svc, logUnmapped } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot()).toMatchObject({ state: 'connected', scene: 'BRB', behaviour: 'idle-away' }));
  expect(obs.sent[0].d.eventSubscriptions).toBe(OBS_SCENES_SUBSCRIPTION | OBS_INPUTS_SUBSCRIPTION | OBS_OUTPUTS_SUBSCRIPTION | OBS_SCENE_ITEMS_SUBSCRIPTION | OBS_SCENE_ITEM_TRANSFORM_SUBSCRIPTION);
  obs.emit('Gaming'); await vi.waitFor(() => expect(svc.snapshot().behaviour).toBe('watching-game'));
  obs.emit('delete system32'); await vi.waitFor(() => expect(svc.snapshot().behaviour).toBe('default'));
  obs.emit('delete system32'); await new Promise(r => setTimeout(r, 15));
  expect(logUnmapped).toHaveBeenCalledTimes(1);
  expect(obs.sent.every(m => m.op === 1 || (m.op === 6 && READS.includes(m.d.requestType)))).toBe(true);
});
it('a late initial reply cannot replace a newer program scene', async () => {
  const obs = await mockObs(true), { svc } = service(obs.url, { timeoutMs: 1000 });
  await vi.waitFor(() => expect(obs.sent.some(m => m.d.requestType === 'GetSceneList')).toBe(true));
  obs.emit('Gaming'); await vi.waitFor(() => expect(svc.snapshot().scene).toBe('Gaming'));
  obs.release(); await new Promise(r => setTimeout(r, 15));
  expect(svc.snapshot().scene).toBe('Gaming');
});
it('disconnect is unknown, reconnect rereads the secret callback, stop prevents retry', async () => {
  const obs = await mockObs(), { svc, publish, password } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  for (const ws of obs.server.clients) ws.terminate();
  await vi.waitFor(() => expect(publish.mock.calls.some(([s]) => s.state === 'unknown')).toBe(true));
  await vi.waitFor(() => expect(password.mock.calls.length).toBeGreaterThan(1));
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  svc.stop(); const n = password.mock.calls.length;
  await new Promise(r => setTimeout(r, 60)); expect(password).toHaveBeenCalledTimes(n);
  expect(svc.snapshot()).toMatchObject({ state: 'unknown', behaviour: 'default', scene: null });
});
it('a silent connection becomes unknown on the read deadline without raw errors', async () => {
  const obs = await mockObs(false, true);
  const { svc, publish } = service(obs.url, { heartbeatMs: 10, timeoutMs: 40, retryMs: 500 });
  await vi.waitFor(() => expect(publish.mock.calls.some(([s]) => s.state === 'connected')).toBe(true));
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('unknown'));
  expect(svc.snapshot().behaviour).toBe('default');
});
it('a mapping edit changes the active state without a new scene event', async () => {
  const obs = await mockObs(); let mapping: unknown = { BRB: 'idle-away' };
  const { svc } = service(obs.url, { mapping: () => mapping });
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  const before = svc.snapshot().revision;
  mapping = { BRB: 'conversational' }; svc.refreshMapping();
  expect(svc.snapshot()).toMatchObject({ behaviour: 'conversational', revision: before + 1 });
  mapping = {}; svc.refreshMapping(); expect(svc.snapshot().behaviour).toBe('default');
});
it('a profile/connection change invalidates the old pending read and owns only one connection', async () => {
  const obs = await mockObs(true), replacement = await mockObs();
  let url = obs.url;
  const { svc } = service(url, { connection: () => ({ url, password: null }), timeoutMs: 1000 });
  await vi.waitFor(() => expect(obs.sent.some(m => m.d.requestType === 'GetSceneList')).toBe(true));
  url = replacement.url; svc.reconnect();
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  expect(replacement.server.clients.size).toBe(1);
  await vi.waitFor(() => expect(obs.server.clients.size).toBe(0));
});

it.each([null, 'wrong-fixture'])('pauses password failures (%s) until a connection edit, on real sockets', async password => {
  const obs = await mockObs(false, false, true);
  const { svc, publish } = service(obs.url, { connection: () => ({ url: obs.url, password }) });
  await vi.waitFor(() => expect(svc.snapshot()).toMatchObject({ state: 'unknown', problem: password ? 'password-wrong' : 'password-needed' }));
  const count = publish.mock.calls.length;
  await new Promise(r => setTimeout(r, 150));
  expect(obs.connections()).toBe(1);
  expect(publish).toHaveBeenCalledTimes(count);
  obs.acceptPassword(); svc.reconnect();
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  expect(svc.snapshot()).not.toHaveProperty('problem');
  expect(obs.connections()).toBe(2);
});

it('backs off unreachable attempts to 30 seconds, emits unchanged failure once, and resets after success', async () => {
  vi.useFakeTimers();
  const connect = vi.spyOn(ObsReader, 'connect').mockRejectedValue(new Error('offline'));
  const { svc, publish } = service('ws://unused', { retryMs: 3000 });
  await vi.advanceTimersByTimeAsync(0);
  for (const [index, delay] of [3000, 6000, 12000, 24000, 30000, 30000].entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(connect).toHaveBeenCalledTimes(index + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(connect).toHaveBeenCalledTimes(index + 2);
  }
  expect(publish).toHaveBeenCalledTimes(1);
  const reader = { close: vi.fn(), request: vi.fn(async () => ({ currentProgramSceneName: 'BRB', scenes: [{ sceneName: 'BRB' }] })) };
  connect.mockResolvedValueOnce(reader as unknown as ObsReader);
  await vi.advanceTimersByTimeAsync(30000);
  expect(svc.snapshot().state).toBe('connected');
  connect.mock.calls.at(-1)![0].onDisconnect!();
  const before = connect.mock.calls.length;
  await vi.advanceTimersByTimeAsync(2999); expect(connect).toHaveBeenCalledTimes(before);
  await vi.advanceTimersByTimeAsync(1); expect(connect).toHaveBeenCalledTimes(before + 1);
});

it.each(['SceneCreated', 'SceneRemoved', 'SceneNameChanged'])('%s refreshes the list on the same socket without a default flash', async eventType => {
  const obs = await mockObs(true), { svc, publish } = service(obs.url, { timeoutMs: 1000 });
  const reads = () => obs.sent.filter(m => m.d.requestType === 'GetSceneList').length;
  await vi.waitFor(() => expect(reads()).toBe(1)); obs.release();
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  publish.mockClear();
  for (const ws of obs.server.clients) ws.send(JSON.stringify({ op: 5, d: { eventType, eventData: { sceneName: 'New name' } } }));
  await vi.waitFor(() => expect(reads()).toBe(2));
  expect(svc.snapshot()).toMatchObject({ state: 'connected', behaviour: 'idle-away' });
  obs.emit('Gaming'); await vi.waitFor(() => expect(svc.snapshot().scene).toBe('Gaming'));
  obs.release(); await new Promise(r => setTimeout(r, 15));
  expect(svc.snapshot()).toMatchObject({ state: 'connected', scene: 'Gaming', behaviour: 'watching-game' });
  expect(obs.connections()).toBe(1);
  expect(publish.mock.calls.every(([s]) => s.state === 'connected')).toBe(true);
  expect(obs.sent.every(m => m.op === 1 || (m.op === 6 && READS.includes(m.d.requestType)))).toBe(true);
});

it('overlapping scene edits keep the newest list when older reads arrive last', async () => {
  const obs = await mockObs(true), { svc, publish } = service(obs.url, { timeoutMs: 1000 });
  await vi.waitFor(() => expect(obs.replies).toHaveLength(1)); obs.release();
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  publish.mockClear();
  for (const eventType of ['SceneCreated', 'SceneNameChanged']) {
    for (const ws of obs.server.clients) ws.send(JSON.stringify({ op: 5, d: { eventType, eventData: {} } }));
  }
  await vi.waitFor(() => expect(obs.replies).toHaveLength(3));
  obs.replies[2]!({ currentProgramSceneName: 'Gaming', scenes: [{ sceneName: 'Gaming' }, { sceneName: 'Newest' }] });
  await vi.waitFor(() => expect(svc.snapshot()).toMatchObject({ scenes: ['Gaming', 'Newest'], sources: { scene: 'Gaming' } }));
  const published = publish.mock.calls.length; // the newest list, then the new live scene's sources
  obs.replies[1]!({ currentProgramSceneName: 'BRB', scenes: [{ sceneName: 'Stale' }] });
  await new Promise(r => setTimeout(r, 15));
  expect(svc.snapshot()).toMatchObject({ scene: 'Gaming', scenes: ['Gaming', 'Newest'], behaviour: 'watching-game' });
  expect(publish).toHaveBeenCalledTimes(published);
  expect(obs.connections()).toBe(1);
});

it('reads whether OBS is streaming and recording at connect, with read requests only', async () => {
  const obs = await mockObs(); obs.outputs.stream = true;
  const { svc } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot()).toMatchObject({ state: 'connected', scene: 'BRB', live: true, recording: false }));
  const asked = obs.sent.filter(m => m.op === 6).map(m => m.d.requestType);
  expect(asked).toEqual(expect.arrayContaining(['GetStreamStatus', 'GetRecordStatus']));
  for (const type of asked) expect(OBS_READ_ONLY_REQUESTS).toContain(type);
  expect([...OBS_READ_ONLY_REQUESTS]).toEqual(['GetVersion', 'GetSceneList', 'GetInputList', 'GetInputSettings', 'GetStreamStatus', 'GetRecordStatus', 'GetSourceScreenshot', 'GetVideoSettings', 'GetSceneItemList']); // the last two: the OBS walls (stream/obs/overlayPart.ts)
});
it('follows OBS going live and recording from its notifications, and publishes each change once', async () => {
  const obs = await mockObs(), { svc, publish } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  expect(svc.snapshot()).toMatchObject({ live: false, recording: false });
  obs.event('StreamStateChanged', { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' });
  await vi.waitFor(() => expect(svc.snapshot().live).toBe(true));
  obs.event('RecordStateChanged', { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' });
  await vi.waitFor(() => expect(svc.snapshot().recording).toBe(true));
  const published = publish.mock.calls.length;
  // The same state again, and a notification that is not in the shape: nothing changes and nothing is published.
  obs.event('StreamStateChanged', { outputActive: true });
  obs.event('RecordStateChanged', { outputActive: 'yes' });
  obs.event('StreamStateChanged', null);
  await new Promise(r => setTimeout(r, 15));
  expect(publish).toHaveBeenCalledTimes(published);
  obs.event('StreamStateChanged', { outputActive: false });
  await vi.waitFor(() => expect(svc.snapshot()).toMatchObject({ live: false, recording: true, scene: 'BRB' }));
});
it('a lost connection is neither live nor recording', async () => {
  const obs = await mockObs(); obs.outputs.stream = true; obs.outputs.record = true;
  const { svc } = service(obs.url, { retryMs: 5000 });
  await vi.waitFor(() => expect(svc.snapshot()).toMatchObject({ live: true, recording: true }));
  for (const ws of obs.server.clients) ws.terminate();
  await vi.waitFor(() => expect(svc.snapshot()).toMatchObject({ state: 'unknown', live: false, recording: false }));
});
it('the snapshot carries the energy column, and an edit of it is published without a scene change', async () => {
  const obs = await mockObs(); let energies: unknown = { BRB: 'idle' };
  const { svc, publish } = service(obs.url, { energies: () => energies });
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  expect(svc.snapshot().energies).toEqual({ BRB: 'idle' });
  const before = publish.mock.calls.length;
  energies = { BRB: 'calm' }; svc.refreshMapping();
  expect(publish).toHaveBeenCalledTimes(before + 1);
  expect(publish.mock.calls.at(-1)![0].energies).toEqual({ BRB: 'calm' });
  // A column that is not one (an old or damaged file) is no column.
  energies = { BRB: 'not a name!' }; svc.refreshMapping();
  expect(svc.snapshot().energies).toEqual({});
});

// ---- The OBS environment: the live scene's sources ride in the snapshot. ----
const cam = (over: Record<string, unknown> = {}) => ({ sceneItemId: 3, sourceName: 'Face cam', sceneItemEnabled: true, isGroup: false,
  sceneItemTransform: { positionX: 1500, positionY: 700, rotation: 0, scaleX: 0.5, scaleY: 0.5, alignment: 5, boundsType: 'OBS_BOUNDS_NONE', boundsAlignment: 0, boundsWidth: 0, boundsHeight: 0, cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0, sourceWidth: 640, sourceHeight: 360 }, ...over });
const listReads = (obs: { sent: any[] }, scene?: string) => obs.sent.filter(m => m.op === 6 && m.d.requestType === 'GetSceneItemList' && (!scene || m.d.requestData?.sceneName === scene)).length;

it('carries the live scene\'s sources with the canvas once connected, asking only read requests', async () => {
  const obs = await mockObs(); obs.items.BRB = [cam()];
  const { svc } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources).toEqual({ scene: 'BRB', canvas: { w: 1920, h: 1080 }, sources: [{ id: 3, name: 'Face cam', rect: { x: 1500, y: 700, w: 320, h: 180 }, visible: true }] }));
  for (const m of obs.sent.filter(m => m.op === 6)) expect(READS).toContain(m.d.requestType);
});

it('a scene switch reads the new scene\'s sources and never shows the old scene\'s under the new name', async () => {
  const obs = await mockObs(); obs.items.BRB = [cam()]; obs.items.Gaming = [cam({ sceneItemId: 9, sourceName: 'Game capture' })];
  const { svc, publish } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('BRB'));
  obs.emit('Gaming');
  await vi.waitFor(() => expect(svc.snapshot().sources?.sources[0]!.name).toBe('Game capture'));
  for (const [s] of publish.mock.calls) if (s.sources) expect(s.sources.scene).toBe(s.scene);
});

it('a source moved, resized, hidden, added or removed in the live scene is read again; a burst is one read; another scene is not read', async () => {
  const obs = await mockObs(); obs.items.BRB = [cam()];
  const { svc } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.sources).toHaveLength(1));
  const before = listReads(obs, 'BRB');
  obs.items.BRB = [cam({ sceneItemTransform: { ...cam().sceneItemTransform, positionX: 100 } })];
  for (let i = 0; i < 20; i++) obs.event('SceneItemTransformChanged', { sceneName: 'BRB', sceneItemId: 3, sceneItemTransform: {} });
  await vi.waitFor(() => expect(svc.snapshot().sources?.sources[0]!.rect.x).toBe(100));
  await new Promise(r => setTimeout(r, 300));
  expect(listReads(obs, 'BRB')).toBe(before + 1);
  obs.event('SceneItemTransformChanged', { sceneName: 'Gaming', sceneItemId: 1 });
  await new Promise(r => setTimeout(r, 300));
  expect(listReads(obs, 'Gaming')).toBe(0);
  for (const [type, items] of [['SceneItemEnableStateChanged', [cam({ sceneItemEnabled: false })]], ['SceneItemCreated', [cam(), cam({ sceneItemId: 4, sourceName: 'Box' })]], ['SceneItemRemoved', [cam({ sceneItemId: 4, sourceName: 'Box' })]]] as const) {
    obs.items.BRB = [...items];
    obs.event(type, { sceneName: 'BRB', sceneItemId: 3 });
    await vi.waitFor(() => expect(svc.snapshot().sources?.sources).toEqual(items.map(i => expect.objectContaining({ id: i.sceneItemId, visible: i.sceneItemEnabled }))));
  }
});

// obs-websocket's InputNameChanged (Inputs category, 1 << 3) is the only word a rename sends.
it('finding 7: a renamed input in the live scene refreshes its list; a rename elsewhere publishes nothing new', async () => {
  const obs = await mockObs(); obs.items.BRB = [cam()];
  const { svc, publish } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.sources[0]!.name).toBe('Face cam'));
  expect(obs.sent[0].d.eventSubscriptions & OBS_INPUTS_SUBSCRIPTION).toBe(OBS_INPUTS_SUBSCRIPTION);
  obs.items.BRB = [cam({ sourceName: 'Webcam' })];
  obs.event('InputNameChanged', { oldInputName: 'Face cam', inputName: 'Webcam', inputUuid: 'u-1' });
  await vi.waitFor(() => expect(svc.snapshot().sources?.sources[0]!.name).toBe('Webcam'));
  const reads = listReads(obs), published = publish.mock.calls.length, revision = svc.snapshot().revision;
  obs.event('InputNameChanged', { oldInputName: 'Mic', inputName: 'Mic 2', inputUuid: 'u-2' });
  obs.event('InputNameChanged', { oldInputName: 7, inputName: null });
  await new Promise(r => setTimeout(r, 300));
  expect(listReads(obs)).toBe(reads);
  expect(publish).toHaveBeenCalledTimes(published);
  expect(svc.snapshot().revision).toBe(revision);
  for (const m of obs.sent.filter(m => m.op === 6)) expect(READS).toContain(m.d.requestType);
});

it('an identical list read again does not advance the revision', async () => {
  const obs = await mockObs(); obs.items.BRB = [cam()];
  const { svc, publish } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.sources).toHaveLength(1));
  const revision = svc.snapshot().revision, published = publish.mock.calls.length, reads = listReads(obs);
  obs.event('SceneItemTransformChanged', { sceneName: 'BRB', sceneItemId: 3 });
  await vi.waitFor(() => expect(listReads(obs)).toBe(reads + 1));
  await new Promise(r => setTimeout(r, 30));
  expect(svc.snapshot().revision).toBe(revision);
  expect(publish).toHaveBeenCalledTimes(published);
});

it('a scene OBS refuses to list carries no sources and keeps the connection', async () => {
  const obs = await mockObs(); delete obs.items.BRB;
  const { svc } = service(obs.url);
  await vi.waitFor(() => expect(listReads(obs, 'BRB')).toBe(1));
  await new Promise(r => setTimeout(r, 30));
  expect(svc.snapshot()).toMatchObject({ state: 'connected', scene: 'BRB' });
  expect(svc.snapshot()).not.toHaveProperty('sources');
  expect(obs.connections()).toBe(1);
});

it('any scene\'s list on demand for the Studio, with the reader\'s problem kinds when it cannot answer', async () => {
  const off = new ObsScenes({ connection: vi.fn(), enabled: () => false, mapping: () => ({}), publish: vi.fn(), logUnmapped: vi.fn() });
  expect(await off.sourcesOf('BRB')).toEqual({ problem: 'unreachable' });
  const obs = await mockObs(); obs.items.Gaming = [cam({ sourceName: 'Game capture' })];
  const { svc } = service(obs.url, { retryMs: 5000 });
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('connected'));
  expect(await svc.sourcesOf('Gaming')).toMatchObject({ scene: 'Gaming', canvas: { w: 1920, h: 1080 }, sources: [{ name: 'Game capture' }] });
  expect(await svc.sourcesOf('Nope')).toEqual({ problem: 'unknown-scene' });
  delete obs.items.Gaming;
  expect(await svc.sourcesOf('Gaming')).toEqual({ problem: 'unknown-scene' });
  for (const ws of obs.server.clients) ws.terminate();
  await vi.waitFor(() => expect(svc.snapshot().state).toBe('unknown'));
  expect(await svc.sourcesOf('Gaming')).toEqual({ problem: 'unreachable' });
});
