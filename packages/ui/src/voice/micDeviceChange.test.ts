/**
 * The mic follows a device change (a track that ended once
 * left the page on "Mic on", deaf, for 6 minutes). The real provider (`avatar/stt.ts`) under the real controller in
 * wake mode; only the browser's media, the audio graph and the voice session are faked. A fake source hears only while
 * its track is live, as a real one does: an ended track delivers nothing.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', async (original) => ({ ...(await original<typeof import('../lib/daemon.ts')>()), daemonHttpUrl: (path: string) => `http://daemon.test${path}` }));
const transport = vi.hoisted(() => ({ request: vi.fn(), close: vi.fn() }));
vi.mock('../avatar/speech/voiceSession.ts', () => ({ VoiceSession: class { request = transport.request; close = transport.close; } }));
import { NemotronSttProvider } from '../avatar/speech/stt.ts';
import { MIC_LOST } from './micFollow.ts';
import { TalkController, type TalkSnapshot } from './talkController.ts';

class FakeTrack extends EventTarget {
  readyState: 'live' | 'ended' = 'live';
  constructor(readonly deviceId: string, readonly groupId: string) { super(); }
  stop() { this.readyState = 'ended'; }
  getSettings() { return { deviceId: this.deviceId, groupId: this.groupId }; }
  /** The OS pulled it: the track ends and says so. */
  pull() { this.stop(); this.dispatchEvent(new Event('ended')); }
}
type Port = { onmessage?: (event: { data: Float32Array }) => void };
let inputs: { deviceId: string; groupId: string; label: string }[];
let tracks: FakeTrack[];
let sources: { track: FakeTrack; port?: Port }[];
let media: EventTarget & { getUserMedia: ReturnType<typeof vi.fn>; enumerateDevices: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.clearAllMocks();
  inputs = [{ deviceId: 'default', groupId: 'g-yeti', label: 'Default - Blue Yeti' }, { deviceId: 'yeti', groupId: 'g-yeti', label: 'Blue Yeti' }];
  tracks = []; sources = [];
  transport.request.mockImplementation(async (method: string, params?: { final?: boolean }) => method === 'transcribe' ? { text: params?.final ? 'hey Draggy fly up' : 'hey' } : { ready: true });
  media = Object.assign(new EventTarget(), {
    getUserMedia: vi.fn(async (c: { audio: { deviceId?: { exact: string } } }) => {
      const wanted = c.audio.deviceId?.exact;
      const row = wanted ? inputs.find(d => d.deviceId === wanted) : inputs.find(d => d.deviceId === 'default');
      if (!row) throw Object.assign(new Error('Requested device not found'), { name: 'NotFoundError' });
      const track = new FakeTrack(row.deviceId, row.groupId); tracks.push(track);
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    }),
    enumerateDevices: vi.fn(async () => inputs.map(d => ({ kind: 'audioinput', ...d }))),
  });
  vi.stubGlobal('navigator', { mediaDevices: media });
  const node = () => ({ connect() { return this; }, disconnect() {}, gain: { value: 0 } });
  vi.stubGlobal('AudioContext', class {
    sampleRate = 16000; destination = {}; audioWorklet = { addModule: async () => {} };
    createGain = node; resume = async () => {}; close = async () => {};
    createMediaStreamSource(stream: { getTracks(): FakeTrack[] }) {
      const source = { track: stream.getTracks()[0]!, connect: (to: { port: Port }) => { (source as { port?: Port }).port = to.port; return to; }, disconnect() { (source as { port?: Port }).port = undefined; } };
      sources.push(source); return source;
    }
  });
  vi.stubGlobal('AudioWorkletNode', class { port: Port = {}; connect = node; disconnect() {} });
});
afterEach(() => vi.unstubAllGlobals());

/** Speech into the mic: only a source whose track is live hears it. One voiced chunk, then enough quiet to end it. */
function speak(): void {
  for (const source of sources) {
    if (source.track.readyState !== 'live' || !source.port) continue;
    source.port.onmessage?.({ data: new Float32Array(4800).fill(0.1) });
    source.port.onmessage?.({ data: new Float32Array(9600) });
  }
}

function wakeTalk(provider: NemotronSttProvider, log?: (line: unknown) => void) {
  const gate = { personaId: 'p1', known: true, running: true, held: false };
  const converseWoken = vi.fn(async () => ({ ok: true, reply: 'On it.' }));
  let last: TalkSnapshot | null = null;
  const controller = new TalkController({ stt: provider, converse: vi.fn(async () => ({ ok: true, reply: '' })), warm: () => {},
    speaking: async () => ({ speaking: false, queued: 0 }), silenceMs: async () => 10, readGate: async () => gate,
    onChange: s => { last = s; }, wakeConfig: async () => ({ words: ['hey'], names: ['Draggy'] }), heard: vi.fn(async () => true), converseWoken, ...(log ? { log } : {}) });
  controller.updateGate(gate); controller.activityConnection(true);
  controller.updateVoice({ mode: 'on', changing: false, error: null, replies: [], library: true });
  return { controller, converseWoken, snapshot: () => last! };
}

it('the track ends and the device changes: the mic reopens, and a wake round is heard afterwards', async () => {
  const provider = new NemotronSttProvider({ input: async () => ({ id: 'yeti', label: 'Blue Yeti' }) });
  const talk = wakeTalk(provider);
  await talk.controller.start();
  await vi.waitFor(() => expect(sources).toHaveLength(1));
  expect(talk.controller.current.micOn).toBe(true);

  tracks[0]!.pull();
  media.dispatchEvent(new Event('devicechange'));

  await vi.waitFor(() => expect(media.getUserMedia).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(sources).toHaveLength(2));
  expect(media.getUserMedia).toHaveBeenLastCalledWith({ audio: expect.objectContaining({ deviceId: { exact: 'yeti' } }) });
  expect(talk.controller.current.micOn).toBe(true);
  speak();
  await vi.waitFor(() => expect(talk.converseWoken).toHaveBeenCalledWith('hey Draggy fly up', expect.anything()));
  talk.controller.dispose();
});

it('the saved mic is gone: it reopens on the default', async () => {
  const provider = new NemotronSttProvider({ input: async () => ({ id: 'yeti', label: 'Blue Yeti' }) });
  const talk = wakeTalk(provider);
  await talk.controller.start();
  await vi.waitFor(() => expect(sources).toHaveLength(1));
  inputs = [{ deviceId: 'default', groupId: 'g-cam', label: 'Default - Webcam Mic' }, { deviceId: 'cam', groupId: 'g-cam', label: 'Webcam Mic' }];
  tracks[0]!.pull();
  await vi.waitFor(() => expect(sources).toHaveLength(2));
  expect(sources[1]!.track.deviceId).toBe('default');
  speak();
  await vi.waitFor(() => expect(talk.converseWoken).toHaveBeenCalledOnce());
  talk.controller.dispose();
});

it('the default input changes with the track still live: the mic moves to the new default', async () => {
  const talk = wakeTalk(new NemotronSttProvider());
  await talk.controller.start();
  await vi.waitFor(() => expect(sources).toHaveLength(1));
  inputs = [{ deviceId: 'default', groupId: 'g-cam', label: 'Default - Webcam Mic' }, { deviceId: 'cam', groupId: 'g-cam', label: 'Webcam Mic' }, { deviceId: 'yeti', groupId: 'g-yeti', label: 'Blue Yeti' }];
  media.dispatchEvent(new Event('devicechange'));
  await vi.waitFor(() => expect(sources).toHaveLength(2));
  expect(tracks[0]!.readyState).toBe('ended');
  expect(sources[1]!.track.groupId).toBe('g-cam');
  talk.controller.dispose();
});

it('a device change that leaves the chosen mic in place does not reopen it', async () => {
  const talk = wakeTalk(new NemotronSttProvider({ input: async () => ({ id: 'yeti', label: 'Blue Yeti' }) }));
  await talk.controller.start();
  await vi.waitFor(() => expect(sources).toHaveLength(1));
  inputs = [...inputs, { deviceId: 'cam', groupId: 'g-cam', label: 'Webcam Mic' }];
  media.dispatchEvent(new Event('devicechange'));
  media.dispatchEvent(new Event('devicechange'));
  await vi.waitFor(() => expect(media.enumerateDevices.mock.calls.length).toBeGreaterThanOrEqual(3));
  expect(media.getUserMedia).toHaveBeenCalledOnce();
  expect(tracks[0]!.readyState).toBe('live');
  talk.controller.dispose();
});

it('no mic is left: the mic shows off with the reason, once, and the close is logged for the daemon', async () => {
  const log = vi.fn();
  const { controller } = wakeTalk(new NemotronSttProvider(), log);
  await controller.start();
  await vi.waitFor(() => expect(sources.length).toBeGreaterThan(0));
  inputs = [];
  tracks.at(-1)!.pull();
  media.dispatchEvent(new Event('devicechange'));
  await vi.waitFor(() => expect(controller.current.micOn).toBe(false));
  expect(controller.current.view.error).toBe(MIC_LOST);
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ evt: 'mic.closed', why: 'stt' }));
  await new Promise(r => setTimeout(r, 20));
  expect(media.getUserMedia.mock.calls.length).toBeLessThanOrEqual(3);
  controller.dispose();
});

it('after a stop, a device change opens nothing', async () => {
  const talk = wakeTalk(new NemotronSttProvider());
  await talk.controller.start();
  await vi.waitFor(() => expect(sources).toHaveLength(1));
  talk.controller.stop();
  media.dispatchEvent(new Event('devicechange'));
  tracks[0]!.dispatchEvent(new Event('ended'));
  await new Promise(r => setTimeout(r, 20));
  expect(media.getUserMedia).toHaveBeenCalledOnce();
  talk.controller.dispose();
});
