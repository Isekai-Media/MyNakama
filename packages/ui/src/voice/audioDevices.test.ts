/** The device lists and how a saved choice reaches capture and playback (wake word design §D). Every device
 *  here is a fake: `mediaDevices` and the audio context are plain objects, so no real mic or speaker is touched. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AudioDevices, DEVICE_FALLBACK, SYSTEM_DEFAULT_ROW, applyChosenOutput, listAudioDevices, matchDevice, openMicrophone,
  micStillChosen, readAudioSettings, sinkOutput, useDeviceNotices,
} from './audioDevices.ts';

type Info = { kind: string; deviceId: string; label: string; groupId?: string };
const mic = (deviceId: string, label: string): Info => ({ kind: 'audioinput', deviceId, label });
const speaker = (deviceId: string, label: string): Info => ({ kind: 'audiooutput', deviceId, label });
/** What Chromium lists before the mic is allowed: one blank entry per kind, no ids, no labels. */
const BEFORE_PERMISSION: Info[] = [mic('', ''), speaker('', ''), { kind: 'videoinput', deviceId: '', label: '' }];
const AFTER_PERMISSION: Info[] = [
  mic('default', 'Default - Shure MV7'), mic('communications', 'Communications - Shure MV7'),
  mic('mv7', 'Shure MV7'), mic('cam', 'Webcam Mic'),
  speaker('default', 'Default - Headphones'), speaker('hp', 'Headphones'), speaker('tv', 'TV Speakers'),
  { kind: 'videoinput', deviceId: 'cam-video', label: 'Webcam' },
];

function fakeMedia(devices: Info[], opts: { missing?: string[]; grant?: () => Info[] } = {}) {
  let list = devices;
  const listeners = new Set<() => void>();
  const stop = vi.fn();
  const media = {
    enumerateDevices: vi.fn(async () => list.map(d => ({ groupId: '', ...d, toJSON() { return this; } }))),
    getUserMedia: vi.fn(async (c: MediaStreamConstraints) => {
      const exact = ((c.audio as MediaTrackConstraints | undefined)?.deviceId as { exact?: string } | undefined)?.exact;
      if (exact && opts.missing?.includes(exact)) throw Object.assign(new Error('gone'), { name: 'OverconstrainedError' });
      if (opts.grant) list = opts.grant();
      return { getTracks: () => [{ stop }] };
    }),
    addEventListener: vi.fn((type: string, fn: () => void) => { if (type === 'devicechange') listeners.add(fn); }),
    removeEventListener: vi.fn((type: string, fn: () => void) => { if (type === 'devicechange') listeners.delete(fn); }),
  };
  return { media: media as unknown as MediaDevices, raw: media, stop, plug(next: Info[]) { list = next; for (const fn of listeners) fn(); }, listeners };
}

function fakeContext(refuse: string[] = []) {
  const ctx = { sinkId: '' as string, setSinkId: vi.fn(async (id: string) => { if (refuse.includes(id)) throw Object.assign(new Error('no'), { name: 'NotFoundError' }); ctx.sinkId = id; }) };
  return ctx;
}

const CAPTURE = { channelCount: 1, echoCancellation: true, noiseSuppression: true };

beforeEach(() => useDeviceNotices.setState({ input: null, output: null }));
afterEach(() => vi.unstubAllGlobals());

describe('the device lists', () => {
  it('lists the mics and speakers under a "System default" row, never the cameras or Chromium\'s own default entries', async () => {
    const lists = await listAudioDevices(fakeMedia(AFTER_PERMISSION).media);
    expect(SYSTEM_DEFAULT_ROW).toEqual({ id: '', label: 'System default' });
    expect(lists).toEqual({
      labelled: true,
      input: [SYSTEM_DEFAULT_ROW, { id: 'mv7', label: 'Shure MV7' }, { id: 'cam', label: 'Webcam Mic' }],
      output: [SYSTEM_DEFAULT_ROW, { id: 'hp', label: 'Headphones' }, { id: 'tv', label: 'TV Speakers' }],
    });
  });

  it('PIN: no device label is shown before the mic is allowed, even when the browser leaks one', async () => {
    expect(await listAudioDevices(fakeMedia(BEFORE_PERMISSION).media)).toEqual({ labelled: false, input: [SYSTEM_DEFAULT_ROW], output: [SYSTEM_DEFAULT_ROW] });
    // An output label with no mic permission (some builds list speakers named) still shows no name.
    const leaky = await listAudioDevices(fakeMedia([mic('', ''), speaker('hp', 'Headphones')]).media);
    expect(leaky.labelled).toBe(false);
    expect(leaky.output).toEqual([SYSTEM_DEFAULT_ROW, { id: 'hp', label: '' }]);
  });

  it('labels appear by asking once through the mic\'s own getUserMedia, whose track is stopped at once', async () => {
    const f = fakeMedia(BEFORE_PERMISSION, { grant: () => AFTER_PERMISSION });
    const devices = new AudioDevices(f.media);
    const lists = await devices.unlock();
    expect(lists.labelled).toBe(true);
    expect(lists.input.map(r => r.label)).toEqual(['System default', 'Shure MV7', 'Webcam Mic']);
    expect(f.raw.getUserMedia).toHaveBeenCalledOnce();
    expect(f.raw.getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(f.stop).toHaveBeenCalledOnce();
    await devices.unlock();
    expect(f.raw.getUserMedia).toHaveBeenCalledOnce();
  });

  it('a refused permission is asked only once and the lists stay nameless', async () => {
    const f = fakeMedia(BEFORE_PERMISSION);
    f.raw.getUserMedia.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    const devices = new AudioDevices(f.media);
    expect((await devices.unlock()).labelled).toBe(false);
    expect((await devices.unlock()).input).toEqual([SYSTEM_DEFAULT_ROW]);
    expect(f.raw.getUserMedia).toHaveBeenCalledOnce();
  });

  it('already allowed: the lists come back with names and nothing is asked', async () => {
    const f = fakeMedia(AFTER_PERMISSION);
    expect((await new AudioDevices(f.media).unlock()).labelled).toBe(true);
    expect(f.raw.getUserMedia).not.toHaveBeenCalled();
  });

  it('refreshes on devicechange and stops listening when unwatched', async () => {
    const f = fakeMedia(AFTER_PERMISSION);
    const seen = vi.fn();
    const unwatch = new AudioDevices(f.media).watch(seen);
    f.plug(AFTER_PERMISSION.filter(d => d.deviceId !== 'tv'));
    await vi.waitFor(() => expect(seen).toHaveBeenCalledOnce());
    expect(seen.mock.calls[0]![0].output).toEqual([SYSTEM_DEFAULT_ROW, { id: 'hp', label: 'Headphones' }]);
    unwatch();
    expect(f.listeners.size).toBe(0);
  });
});

describe('finding a saved device', () => {
  const rows = [SYSTEM_DEFAULT_ROW, { id: 'mv7', label: 'Shure MV7' }, { id: 'cam', label: 'Webcam Mic' }];
  it('by id first', () => expect(matchDevice({ id: 'cam', label: 'Shure MV7' }, rows, true)).toEqual({ id: 'cam', missing: false }));
  it('then by label: the dev page and the build see different ids for the same mic', () =>
    expect(matchDevice({ id: 'other-origin-id', label: 'Shure MV7' }, rows, true)).toEqual({ id: 'mv7', missing: false }));
  it('else the default, and it says so', () =>
    expect(matchDevice({ id: 'yeti', label: 'Blue Yeti' }, rows, true)).toEqual({ id: null, missing: true }));
  it('no choice is the default, with nothing to say', () => {
    expect(matchDevice(null, rows, true)).toEqual({ id: null, missing: false });
    expect(matchDevice(undefined, rows, true)).toEqual({ id: null, missing: false });
  });
  it('before permission nothing can be checked: the saved id is tried and the open decides', () =>
    expect(matchDevice({ id: 'mv7', label: 'Shure MV7' }, [SYSTEM_DEFAULT_ROW], false)).toEqual({ id: 'mv7', missing: false }));
});

describe('the chosen mic', () => {
  it('opens the chosen mic by exact id, keeping the capture constraints', async () => {
    const f = fakeMedia(AFTER_PERMISSION);
    await openMicrophone(CAPTURE, { id: 'other-origin-id', label: 'Webcam Mic' }, f.media);
    expect(f.raw.getUserMedia).toHaveBeenCalledWith({ audio: { ...CAPTURE, deviceId: { exact: 'cam' } } });
    expect(useDeviceNotices.getState().input).toBeNull();
  });

  it('no choice opens the default with no device constraint and never lists devices', async () => {
    const f = fakeMedia(AFTER_PERMISSION);
    await openMicrophone(CAPTURE, null, f.media);
    expect(f.raw.getUserMedia).toHaveBeenCalledWith({ audio: CAPTURE });
    expect(f.raw.enumerateDevices).not.toHaveBeenCalled();
  });

  it('PIN: an unplugged saved mic falls back to the default and says so', async () => {
    const f = fakeMedia(AFTER_PERMISSION);
    const stream = await openMicrophone(CAPTURE, { id: 'yeti', label: 'Blue Yeti' }, f.media);
    expect(stream).toBeTruthy();
    expect(f.raw.getUserMedia).toHaveBeenCalledOnce();
    expect(f.raw.getUserMedia).toHaveBeenCalledWith({ audio: CAPTURE });
    expect(useDeviceNotices.getState().input).toBe(DEVICE_FALLBACK);
    expect(DEVICE_FALLBACK).toBe('Not found, using the default');
  });

  it('PIN: a mic gone between the listing and the open (OverconstrainedError) opens the default and says so', async () => {
    const f = fakeMedia(BEFORE_PERMISSION, { missing: ['mv7'] });
    await openMicrophone(CAPTURE, { id: 'mv7', label: 'Shure MV7' }, f.media);
    expect(f.raw.getUserMedia.mock.calls.map(c => c[0])).toEqual([
      { audio: { ...CAPTURE, deviceId: { exact: 'mv7' } } }, { audio: CAPTURE },
    ]);
    expect(useDeviceNotices.getState().input).toBe(DEVICE_FALLBACK);
  });

  it('a refused permission is not a missing device: it is thrown, never hidden behind the default', async () => {
    const f = fakeMedia(AFTER_PERMISSION);
    f.raw.getUserMedia.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    await expect(openMicrophone(CAPTURE, { id: 'mv7', label: 'Shure MV7' }, f.media)).rejects.toThrow('denied');
    expect(f.raw.getUserMedia).toHaveBeenCalledOnce();
  });

  it('the mic coming back clears the line', async () => {
    useDeviceNotices.setState({ input: DEVICE_FALLBACK });
    await openMicrophone(CAPTURE, { id: 'mv7', label: 'Shure MV7' }, fakeMedia(AFTER_PERMISSION).media);
    expect(useDeviceNotices.getState().input).toBeNull();
  });
});

describe('the chosen speakers', () => {
  it('sinks the context to the chosen speakers, found by label when the id is another origin\'s', async () => {
    const ctx = fakeContext();
    await sinkOutput(ctx, { id: 'other-origin-id', label: 'TV Speakers' }, fakeMedia(AFTER_PERMISSION).media);
    expect(ctx.setSinkId).toHaveBeenCalledWith('tv');
    expect(useDeviceNotices.getState().output).toBeNull();
  });

  it('PIN: unplugged saved speakers fall back to the default and say so', async () => {
    const ctx = fakeContext();
    await sinkOutput(ctx, { id: 'monitor', label: 'Studio Monitors' }, fakeMedia(AFTER_PERMISSION).media);
    expect(ctx.setSinkId).not.toHaveBeenCalled();
    expect(ctx.sinkId).toBe('');
    expect(useDeviceNotices.getState().output).toBe(DEVICE_FALLBACK);
  });

  it('a refused sink stays on the default with the same line', async () => {
    const ctx = fakeContext(['tv']);
    ctx.sinkId = 'hp';
    await sinkOutput(ctx, { id: 'tv', label: 'TV Speakers' }, fakeMedia(AFTER_PERMISSION).media);
    expect(ctx.setSinkId.mock.calls.map(c => c[0])).toEqual(['tv', '']);
    expect(ctx.sinkId).toBe('');
    expect(useDeviceNotices.getState().output).toBe(DEVICE_FALLBACK);
  });

  it('the same sink twice is set once; clearing the choice goes back to the default', async () => {
    const ctx = fakeContext(), f = fakeMedia(AFTER_PERMISSION);
    await sinkOutput(ctx, { id: 'hp', label: 'Headphones' }, f.media);
    await sinkOutput(ctx, { id: 'hp', label: 'Headphones' }, f.media);
    expect(ctx.setSinkId).toHaveBeenCalledOnce();
    await sinkOutput(ctx, null, f.media);
    expect(ctx.setSinkId.mock.calls.map(c => c[0])).toEqual(['hp', '']);
  });
});

describe('the choice comes from the daemon\'s settings', () => {
  it('reads audio.input and audio.output from the settings, never localStorage', async () => {
    const storage = { getItem: vi.fn() };
    vi.stubGlobal('localStorage', storage);
    const load = vi.fn(async () => ({ settings: { audio: { input: { id: 'mv7', label: 'Shure MV7' }, output: null } } }));
    expect(await readAudioSettings(load as never)).toEqual({ input: { id: 'mv7', label: 'Shure MV7' }, output: null });
    expect(storage.getItem).not.toHaveBeenCalled();
  });

  it('no audio block, or a daemon that cannot answer, is the system default', async () => {
    expect(await readAudioSettings((async () => ({ settings: {} })) as never)).toEqual({});
    expect(await readAudioSettings((async () => { throw new Error('down'); }) as never)).toEqual({});
  });

  it('applies the saved speakers to a context that can be re-sinked', async () => {
    const f = fakeMedia(AFTER_PERMISSION);
    vi.stubGlobal('navigator', { mediaDevices: f.media });
    const ctx = fakeContext();
    await applyChosenOutput(ctx, async () => ({ output: { id: 'tv', label: 'TV Speakers' } }));
    expect(ctx.setSinkId).toHaveBeenCalledWith('tv');
  });

  it('OBS\'s browser source is never re-sinked, and its settings are not even read', async () => {
    vi.stubGlobal('window', { obsstudio: { pluginVersion: '30' } });
    const ctx = fakeContext(), read = vi.fn(async () => ({ output: { id: 'tv', label: 'TV Speakers' } }));
    await applyChosenOutput(ctx, read);
    expect(read).not.toHaveBeenCalled();
    expect(ctx.setSinkId).not.toHaveBeenCalled();
  });

  it('a context that cannot be re-sinked is left alone without reading anything', async () => {
    const read = vi.fn(async () => ({}));
    await applyChosenOutput({}, read);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('is the open mic still the chosen one (the mic follows a device change)', () => {
  const track = (deviceId: string, groupId: string, readyState: MediaStreamTrackState = 'live') => ({ readyState, getSettings: () => ({ deviceId, groupId }) });
  const list = (infos: Info[]) => ({ enumerateDevices: vi.fn(async () => infos as MediaDeviceInfo[]), getUserMedia: vi.fn() });
  const yeti = { ...mic('yeti', 'Blue Yeti'), groupId: 'g-yeti' }, cam = { ...mic('cam', 'Webcam Mic'), groupId: 'g-cam' };
  const def = (groupId: string) => ({ ...mic('default', 'Default'), groupId });
  it('an ended track is never chosen, without reading the list', async () => {
    const devices = list([yeti]);
    expect(await micStillChosen(track('yeti', 'g-yeti', 'ended'), null, devices)).toBe(false);
    expect(devices.enumerateDevices).not.toHaveBeenCalled();
  });
  it('a live track whose device left the list is not chosen', async () => {
    expect(await micStillChosen(track('yeti', 'g-yeti'), { id: 'yeti', label: 'Blue Yeti' }, list([def('g-cam'), cam]))).toBe(false);
  });
  it('the saved mic came back while the default was in use: not chosen, so it reopens on the saved one', async () => {
    expect(await micStillChosen(track('default', 'g-cam'), { id: 'yeti', label: 'Blue Yeti' }, list([def('g-cam'), cam, yeti]))).toBe(false);
  });
  it('on the saved mic, or on the default that still points at the same device: chosen', async () => {
    expect(await micStillChosen(track('yeti', 'g-yeti'), { id: 'yeti', label: 'Blue Yeti' }, list([def('g-cam'), cam, yeti]))).toBe(true);
    expect(await micStillChosen(track('default', 'g-yeti'), null, list([def('g-yeti'), yeti, cam]))).toBe(true);
  });
  it('no saved mic and the system default moved to another device: not chosen', async () => {
    expect(await micStillChosen(track('default', 'g-yeti'), null, list([def('g-cam'), yeti, cam]))).toBe(false);
  });
  it('a list that cannot be read is no reason to reopen a live track', async () => {
    const devices = { enumerateDevices: vi.fn(async () => { throw new Error('busy'); }), getUserMedia: vi.fn() };
    expect(await micStillChosen(track('yeti', 'g-yeti'), null, devices)).toBe(true);
  });
});
