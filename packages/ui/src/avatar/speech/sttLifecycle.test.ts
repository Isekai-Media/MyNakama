import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The daemon's address is set at app boot; here a fake one, and `fetch` is faked wherever the settings are read.
vi.mock('../../lib/daemon.ts', async (original) => ({ ...(await original<typeof import('../../lib/daemon.ts')>()), daemonHttpUrl: (path: string) => `http://daemon.test${path}` }));
const transport = vi.hoisted(() => ({ request: vi.fn(), close: vi.fn(), terminal: undefined as ((error: Error) => void) | undefined }));
vi.mock('./voiceSession.ts', () => ({ VoiceSession: class { constructor(terminal: (error: Error) => void) { transport.terminal = terminal; } request = transport.request; close = transport.close; } }));
import { NemotronSttProvider, createSttProvider } from './stt.ts';
let capture: { onmessage?: (event: { data: Float32Array }) => void };
const stopTrack = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  transport.request.mockImplementation(async (method: string) => method === 'transcribe' ? { text: 'last word' } : { ready: true });
  const node = () => ({ connect() { return this; }, disconnect() {}, gain: { value: 0 } });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] })) } });
  vi.stubGlobal('AudioContext', class {
    sampleRate = 16000; destination = {}; audioWorklet = { addModule: async () => {} };
    createGain = node; createMediaStreamSource = node; resume = async () => {}; close = async () => {};
  });
  vi.stubGlobal('AudioWorkletNode', class {
    port = {}; constructor() { capture = this.port; } connect = node; disconnect() {}
  });
});
afterEach(() => vi.unstubAllGlobals());
describe('conversation microphone lifecycle', () => {
  it('server Stop closes a silent microphone immediately and never flushes a buffered transcript', async () => {
    const started=vi.fn(),error=vi.fn(),final=vi.fn(),provider=new NemotronSttProvider();
    provider.start({onStart:started,onError:error,onFinal:final});
    await vi.waitFor(()=>expect(started).toHaveBeenCalledOnce());
    capture.onmessage?.({data:new Float32Array(512)});
    transport.terminal!(new Error('Voice is off'));
    transport.terminal!(new Error('late close'));
    expect(stopTrack).toHaveBeenCalledOnce();expect(error).toHaveBeenCalledOnce();expect(final).not.toHaveBeenCalled();
    capture.onmessage?.({data:new Float32Array(9600).fill(.1)});
    expect(transport.request.mock.calls.map(call=>call[0])).toEqual(['warm']);
    provider.dispose();
  });
  it('late microphone permission cannot resurrect capture after global Stop', async () => {
    let grant!: (stream: object) => void;
    vi.mocked(navigator.mediaDevices.getUserMedia).mockImplementation(()=>new Promise(resolve=>{grant=resolve as typeof grant;}));
    const provider=new NemotronSttProvider(),started=vi.fn();provider.start({onStart:started});
    await vi.waitFor(()=>expect(grant).toBeTypeOf('function'));
    transport.terminal!(new Error('Voice is off'));grant({getTracks:()=>[{stop:stopTrack}]});
    await vi.waitFor(()=>expect(stopTrack).toHaveBeenCalledOnce());
    expect(started).not.toHaveBeenCalled();provider.dispose();
  });
  it('stops physical capture immediately but drains the accepted final word before closing its session', async () => {
    let finish!: (value: object) => void;
    transport.request.mockImplementation(async (method: string) => method === 'transcribe' ? new Promise(resolve => { finish = resolve; }) : {});
    const started = vi.fn(), final = vi.fn(), ended = vi.fn(); const provider = new NemotronSttProvider();
    provider.start({ onStart: started, onFinal: final, onEnd: ended });
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    capture.onmessage?.({ data: new Float32Array(512).fill(0.1) }); provider.stop();
    expect(stopTrack).toHaveBeenCalledOnce(); expect(transport.close).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(transport.request.mock.calls.at(-1)?.[1]).toMatchObject({ final: true });
    finish({ text: 'last word' });
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());
    expect(final).toHaveBeenCalledWith('last word'); expect(transport.close).toHaveBeenCalledOnce();
  });
  it('never replays queued appends after an uncertain recognition failure', async () => {
    const provider = new NemotronSttProvider(), started = vi.fn(), error = vi.fn();
    provider.start({ onStart: started, onError: error });
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    transport.request.mockRejectedValue(new Error('connection lost'));
    capture.onmessage?.({ data: new Float32Array(9600).fill(0.1) });
    capture.onmessage?.({ data: new Float32Array(9600).fill(0.1) });
    provider.stop();
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(transport.request.mock.calls.filter(call => call[0] === 'transcribe')).toHaveLength(1);
    provider.dispose();
  });
});
describe('the dev-event trace on a final (the voice-in trace join)', () => {
  const speakOneWord = async (result: object) => {
    transport.request.mockImplementation(async (method: string) => method === 'transcribe' ? result : {});
    const started = vi.fn(), final = vi.fn(), ended = vi.fn(), provider = new NemotronSttProvider();
    provider.start({ onStart: started, onFinal: final, onEnd: ended });
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    capture.onmessage?.({ data: new Float32Array(512).fill(0.1) }); provider.stop();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());
    return final;
  };
  it('hands the daemon`s trace to onFinal with the text', async () => {
    expect(await speakOneWord({ text: 'wave', trace: 't-0123456789ab' })).toHaveBeenCalledWith('wave', 't-0123456789ab');
  });
  it('with dev events off (no trace) the final is exactly as before, and a malformed trace is never passed on', async () => {
    expect((await speakOneWord({ text: 'wave' })).mock.calls).toEqual([['wave']]);
    expect((await speakOneWord({ text: 'wave', trace: 'my words' })).mock.calls).toEqual([['wave']]);
  });
});
describe('the chosen mic (wake word card 5)', () => {
  const CAPTURE = { channelCount: 1, echoCancellation: true, noiseSuppression: true };
  const listed = (devices: { kind: string; deviceId: string; label: string }[]) => vi.mocked(navigator.mediaDevices).enumerateDevices = vi.fn(async () => devices as MediaDeviceInfo[]);
  it('opens the saved mic by exact id', async () => {
    listed([{ kind: 'audioinput', deviceId: 'mv7', label: 'Shure MV7' }]);
    const started = vi.fn(), provider = new NemotronSttProvider({ input: async () => ({ id: 'mv7', label: 'Shure MV7' }) });
    provider.start({ onStart: started });
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: { ...CAPTURE, deviceId: { exact: 'mv7' } } });
    provider.dispose();
  });
  it('PIN: an unplugged saved mic still starts, on the default, and says so', async () => {
    const { useDeviceNotices, DEVICE_FALLBACK } = await import('../../voice/audioDevices.ts');
    useDeviceNotices.setState({ input: null, output: null });
    listed([{ kind: 'audioinput', deviceId: 'cam', label: 'Webcam Mic' }]);
    const started = vi.fn(), error = vi.fn();
    const provider = new NemotronSttProvider({ input: async () => ({ id: 'yeti', label: 'Blue Yeti' }) });
    provider.start({ onStart: started, onError: error });
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(error).not.toHaveBeenCalled();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: CAPTURE });
    expect(useDeviceNotices.getState().input).toBe(DEVICE_FALLBACK);
    provider.dispose();
  });
  it('a provider made with no choice opens the default exactly as before', async () => {
    const started = vi.fn(), provider = new NemotronSttProvider();
    provider.start({ onStart: started });
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: CAPTURE });
    provider.dispose();
  });
  it('the conversation\'s provider reads the choice from the daemon\'s settings (audio.input)', async () => {
    const read = vi.fn(async () => ({ ok: true, json: async () => ({ settings: { audio: { input: { id: 'mv7', label: 'Shure MV7' } } } }) }));
    vi.stubGlobal('fetch', read);
    listed([{ kind: 'audioinput', deviceId: 'mv7', label: 'Shure MV7' }]);
    const started = vi.fn(), provider = createSttProvider({ continuous: true });
    provider.start({ onStart: started });
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(read).toHaveBeenCalled();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: { ...CAPTURE, deviceId: { exact: 'mv7' } } });
    provider.dispose?.();
  });
});
