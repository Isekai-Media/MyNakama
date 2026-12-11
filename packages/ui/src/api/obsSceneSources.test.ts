/** Any scene's sources for the Studio's OBS list (`GET /api/obs/scene-sources?scene=`), read as outside data. */
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => `http://d${p}`, daemonWsUrl: (p: string) => `ws://d${p}` }));
import { getSceneSources, readSceneSources } from './obsScenes.ts';

const good = { scene: 'Live & Chat', canvas: { w: 1920, h: 1080 }, sources: [{ id: 1, name: 'Face Cam', rect: { x: 1, y: 2, w: 3, h: 4 }, visible: true }] };
const answer = (status: number, body: unknown) => vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => vi.unstubAllGlobals());

it('answers the list, the scene name sent as one encoded query value', async () => {
  const f = answer(200, good);
  vi.stubGlobal('fetch', f);
  expect(await getSceneSources('Live & Chat')).toEqual({ ok: true, sources: good });
  expect(f.mock.calls[0]![0]).toBe('http://d/api/obs/scene-sources?scene=Live%20%26%20Chat');
});

it('a refusal names its problem; anything else is a plain failure', async () => {
  vi.stubGlobal('fetch', answer(503, { problem: 'unreachable' }));
  expect(await getSceneSources('Live')).toEqual({ ok: false, problem: 'unreachable' });
  vi.stubGlobal('fetch', answer(404, { problem: 'unknown-scene' }));
  expect(await getSceneSources('Live')).toEqual({ ok: false, problem: 'unknown-scene' });
  vi.stubGlobal('fetch', answer(200, { scene: 'Live', canvas: { w: 1, h: 1 }, sources: 'x' }));
  expect(await getSceneSources('Live')).toEqual({ ok: false, problem: 'failed' });
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('daemon gone'); }));
  expect(await getSceneSources('Live')).toEqual({ ok: false, problem: 'failed' });
});

it('the reader refuses a malformed list', () => {
  expect(readSceneSources(good)).toEqual(good);
  expect(readSceneSources({ ...good, canvas: { w: -1, h: 2 } })).toBeNull();
  expect(readSceneSources({ ...good, sources: [{ ...good.sources[0], name: '' }] })).toBeNull();
  expect(readSceneSources({ ...good, sources: [{ ...good.sources[0], rect: { x: 'a', y: 0, w: 1, h: 1 } }] })).toBeNull();
  expect(readSceneSources({ ...good, sources: [{ ...good.sources[0], visible: 'yes' }] })).toBeNull();
  expect(readSceneSources(null)).toBeNull();
});
