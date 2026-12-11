/**
 * The live scene's list names Nakama's own overlays by their address, follows OBS's edits
 * (an address edited, an input renamed, a scene switched) and never moves or changes anything in OBS.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import type { AddressInfo } from 'node:net';
import type { ObsSceneSource } from '@nakama/contracts/obs';
import { ObsScenes } from './sceneSubscription.js';
import { OBS_READ_ONLY_REQUESTS } from './obsReader.js';

const BASE = 'http://127.0.0.1:3737';
const owned: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const stop of owned.reverse()) await stop(); owned.length = 0; });

const transform = (x: number, y: number, w: number, h: number) => ({ positionX: x, positionY: y, rotation: 0, scaleX: 1, scaleY: 1, alignment: 5, sourceWidth: w, sourceHeight: h, cropLeft: 0, cropRight: 0, cropTop: 0, cropBottom: 0, boundsType: 'OBS_BOUNDS_NONE', boundsWidth: 0, boundsHeight: 0 });
const item = (id: number, name: string, inputKind: string | null, rect: [number, number, number, number], enabled = true) =>
  ({ sceneItemId: id, sourceName: name, inputKind, isGroup: inputKind === null ? false : null, sceneItemEnabled: enabled, sceneItemTransform: transform(...rect) });

/** An obs-websocket 5 that answers like OBS for one streamer's scenes, each browser source with its own address. */
async function fakeObs() {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => server.once('listening', resolve));
  owned.push(() => new Promise<void>(resolve => { for (const ws of server.clients) ws.terminate(); server.close(() => resolve()); }));
  const sent: Array<{ op: number; d: any }> = [];
  const urls: Record<string, string> = {
    'Chat box': `${BASE}/overlay/chat?size=compact`,
    'Dragon': 'http://localhost:3737/overlay/avatar?persona=p&world=obs_stage',
    'My desk': `${BASE}/overlay/chat/desk`,
    'Other port chat': 'http://127.0.0.1:9999/overlay/chat',
    'Alerts site': 'https://example.com/overlay/chat',
  };
  const items: Record<string, unknown[]> = {
    Gaming: [
      item(1, 'Game capture', 'game_capture', [0, 0, 1920, 1080]),
      item(2, 'Chat box', 'browser_source', [40, 620, 560, 420]),
      item(3, 'Dragon', 'browser_source', [0, 0, 1920, 1080]),
      item(4, 'My desk', 'browser_source', [1400, 40, 480, 600]),
      item(5, 'Other port chat', 'browser_source', [10, 10, 100, 100]),
      item(6, 'Alerts site', 'browser_source', [20, 20, 100, 100]),
      item(7, 'Webcam group', null, [1500, 700, 400, 300]),
    ],
    BRB: [item(1, 'BRB card', 'image_source', [0, 0, 1920, 1080])],
  };
  let scene = 'Gaming';
  server.on('connection', ws => {
    ws.send(JSON.stringify({ op: 0, d: { rpcVersion: 1 } }));
    ws.on('message', raw => {
      const msg = JSON.parse(String(raw)); sent.push(msg);
      if (msg.op === 1) ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      if (msg.op !== 6) return;
      const { requestType: type, requestId, requestData } = msg.d;
      const ok = (data: unknown) => ws.send(JSON.stringify({ op: 7, d: { requestId, requestStatus: { result: true }, responseData: data } }));
      const refuse = () => ws.send(JSON.stringify({ op: 7, d: { requestId, requestStatus: { result: false, code: 600 } } }));
      if (type === 'GetSceneList') ok({ currentProgramSceneName: scene, scenes: Object.keys(items).map(sceneName => ({ sceneName })) });
      else if (type === 'GetVideoSettings') ok({ baseWidth: 1920, baseHeight: 1080, outputWidth: 1280, outputHeight: 720 });
      else if (type === 'GetSceneItemList') items[requestData?.sceneName] ? ok({ sceneItems: items[requestData.sceneName] }) : refuse();
      else if (type === 'GetInputSettings') requestData?.inputName in urls ? ok({ inputKind: 'browser_source', inputSettings: { url: urls[requestData.inputName], width: 800 } }) : refuse();
      else ok({ outputActive: false });
    });
  });
  const event = (eventType: string, eventData: unknown) => { for (const ws of server.clients) ws.send(JSON.stringify({ op: 5, d: { eventType, eventData } })); };
  const asked = (type: string) => sent.filter(m => m.op === 6 && m.d.requestType === type);
  return { sent, urls, items, event, asked, switchTo: (name: string) => { scene = name; event('CurrentProgramSceneChanged', { sceneName: name }); }, url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
function service(url: string, overlayBase: string | null = BASE) {
  const publish = vi.fn();
  const svc = new ObsScenes({ connection: () => ({ url, password: null }), mapping: () => ({}), publish, logUnmapped: () => {}, retryMs: 20, timeoutMs: 500, heartbeatMs: 5000, ...(overlayBase ? { overlayBase } : {}) });
  owned.push(() => svc.stop()); svc.start();
  return { svc, publish };
}
const named = (sources: ObsSceneSource[] | undefined) => Object.fromEntries((sources ?? []).filter(s => s.overlay).map(s => [s.name, s.overlay]));

it('names the chat and the companion by their address, with their place; the desk, another port, a website and other kinds are none', async () => {
  const obs = await fakeObs(), { svc } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('Gaming'));
  const { sources } = svc.snapshot().sources!;
  expect(named(sources)).toEqual({ 'Chat box': 'chat', Dragon: 'companion' });
  expect(sources.find(s => s.name === 'Chat box')).toEqual({ id: 2, name: 'Chat box', rect: { x: 40, y: 620, w: 560, h: 420 }, visible: true, overlay: 'chat' });
  expect(sources.find(s => s.name === 'My desk')).not.toHaveProperty('overlay');
  // Only browser sources are asked for their address, each once; the address never rides the snapshot.
  expect(obs.asked('GetInputSettings').map(m => m.d.requestData.inputName).sort()).toEqual(['Alerts site', 'Chat box', 'Dragon', 'My desk', 'Other port chat']);
  expect(JSON.stringify(svc.snapshot())).not.toContain('/overlay/');
});

it('the OBS link stays read-only: the request list does not grow and nothing outside it is sent', async () => {
  expect([...OBS_READ_ONLY_REQUESTS]).toEqual(['GetVersion', 'GetSceneList', 'GetInputList', 'GetInputSettings', 'GetStreamStatus', 'GetRecordStatus', 'GetSourceScreenshot', 'GetVideoSettings', 'GetSceneItemList']);
  const obs = await fakeObs(), { svc } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('Gaming'));
  obs.event('SceneItemTransformChanged', { sceneName: 'Gaming', sceneItemId: 2, sceneItemTransform: {} });
  obs.event('InputSettingsChanged', { inputName: 'Chat box', inputSettings: {} });
  obs.switchTo('BRB');
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('BRB'));
  expect(obs.sent.filter(m => m.op === 6).every(m => (OBS_READ_ONLY_REQUESTS as readonly string[]).includes(m.d.requestType))).toBe(true);
  expect(obs.sent.every(m => m.op === 1 || m.op === 6)).toBe(true);
});

it('a move re-reads the place without asking the addresses again', async () => {
  const obs = await fakeObs(), { svc } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('Gaming'));
  const asked = obs.asked('GetInputSettings').length;
  (obs.items.Gaming![1] as any).sceneItemTransform = transform(1300, 600, 560, 420);
  obs.event('SceneItemTransformChanged', { sceneName: 'Gaming', sceneItemId: 2, sceneItemTransform: {} });
  await vi.waitFor(() => expect(svc.snapshot().sources!.sources.find(s => s.overlay === 'chat')?.rect).toEqual({ x: 1300, y: 600, w: 560, h: 420 }));
  expect(obs.asked('GetInputSettings')).toHaveLength(asked);
});

it('an address edited in OBS (InputSettingsChanged) names the source anew, both ways', async () => {
  const obs = await fakeObs(), { svc } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('Gaming'));
  obs.urls['My desk'] = `${BASE}/overlay/chat`;
  obs.urls['Chat box'] = 'https://example.com/chat';
  obs.event('InputSettingsChanged', { inputName: 'My desk', inputSettings: { url: 'ignored' } });
  obs.event('InputSettingsChanged', { inputName: 'Chat box', inputSettings: {} });
  await vi.waitFor(() => expect(named(svc.snapshot().sources?.sources)).toEqual({ 'My desk': 'chat', Dragon: 'companion' }));
  // A settings edit of a source not on the live scene reads nothing.
  const reads = obs.asked('GetSceneItemList').length;
  obs.event('InputSettingsChanged', { inputName: 'Somewhere else', inputSettings: {} });
  await new Promise(r => setTimeout(r, 250));
  expect(obs.asked('GetSceneItemList')).toHaveLength(reads);
});

it('a renamed input is asked for its address under its new name', async () => {
  const obs = await fakeObs(), { svc } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('Gaming'));
  obs.urls['Stream chat'] = obs.urls['Chat box']!;
  (obs.items.Gaming![1] as any).sourceName = 'Stream chat';
  obs.event('InputNameChanged', { oldInputName: 'Chat box', inputName: 'Stream chat' });
  await vi.waitFor(() => expect(named(svc.snapshot().sources?.sources)).toEqual({ 'Stream chat': 'chat', Dragon: 'companion' }));
});

it('never a stale place: a scene without the overlay, a removed source and a hidden one each read as they are', async () => {
  const obs = await fakeObs(), { svc, publish } = service(obs.url);
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('Gaming'));
  obs.switchTo('BRB');
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('BRB'));
  expect(named(svc.snapshot().sources?.sources)).toEqual({});
  // Every published snapshot carries only its own scene's list, never the last scene's under the new name.
  for (const [snap] of publish.mock.calls) if (snap.sources) expect(snap.sources.scene).toBe(snap.scene);
  obs.switchTo('Gaming');
  await vi.waitFor(() => expect(named(svc.snapshot().sources?.sources)).toEqual({ 'Chat box': 'chat', Dragon: 'companion' }));
  (obs.items.Gaming![2] as any).sceneItemEnabled = false;
  obs.items.Gaming!.splice(1, 1);
  obs.event('SceneItemRemoved', { sceneName: 'Gaming', sourceName: 'Chat box', sceneItemId: 2 });
  await vi.waitFor(() => expect(named(svc.snapshot().sources?.sources)).toEqual({ Dragon: 'companion' }));
  expect(svc.snapshot().sources!.sources.find(s => s.overlay === 'companion')?.visible).toBe(false);
});

it('the Studio read of another scene names the overlays too', async () => {
  const obs = await fakeObs(), { svc } = service(obs.url);
  obs.items.Other = [item(1, 'Chat box', 'browser_source', [0, 0, 300, 300])];
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('Gaming'));
  obs.event('SceneListChanged', { scenes: Object.keys(obs.items).map(sceneName => ({ sceneName })) });
  await vi.waitFor(() => expect(svc.snapshot().scenes).toContain('Other'));
  const other = await svc.sourcesOf('Other');
  expect('sources' in other && named(other.sources)).toEqual({ 'Chat box': 'chat' });
});

it('without the daemon address no source is named and no address is asked', async () => {
  const obs = await fakeObs(), { svc } = service(obs.url, null);
  await vi.waitFor(() => expect(svc.snapshot().sources?.scene).toBe('Gaming'));
  expect(named(svc.snapshot().sources?.sources)).toEqual({});
  expect(obs.asked('GetInputSettings')).toHaveLength(0);
});
