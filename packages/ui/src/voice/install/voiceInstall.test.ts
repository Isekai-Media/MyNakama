import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VOICE_INSTALL_DISK_BYTES, VOICE_INSTALL_DOWNLOAD_BYTES, VOICE_INSTALL_QUESTION, type VoiceInstallSnapshot } from '@nakama/contracts/voice';

const api = vi.hoisted(() => ({ get: vi.fn(), start: vi.fn() }));
vi.mock('../../api/voiceInstall.ts', () => ({ getVoiceInstall: api.get, startVoiceInstall: api.start }));
import { gb, sizeSentence, voiceInstallView } from './progress.ts';
import { useVoiceInstallStore, VOICE_INSTALL_POLL_MS } from './store.ts';

/** The shared voice install (the mic rule and Settings reuse it): what a screen says at each state, and one store that follows
 *  the daemon's install while it runs. */
const snap = (over: Partial<VoiceInstallSnapshot> = {}): VoiceInstallSnapshot => ({
  installed: false, source: 'none', state: 'idle', bytesDone: 0, bytesTotal: 0,
  downloadBytes: VOICE_INSTALL_DOWNLOAD_BYTES, diskBytes: VOICE_INSTALL_DISK_BYTES, question: VOICE_INSTALL_QUESTION, ...over,
} as VoiceInstallSnapshot);

describe('what the panel says', () => {
  it('states the size the way B words it: about 1.2 GB down, 1.7 GB on this PC', () => {
    expect(gb(VOICE_INSTALL_DOWNLOAD_BYTES)).toBe('1.2 GB');
    expect(sizeSentence(null)).toBe('It downloads about 1.2 GB and uses about 1.7 GB on this PC.');
    expect(voiceInstallView(snap())).toEqual({ phase: 'offer', percent: null, line: sizeSentence(null) });
  });
  it('running: the step name, the bytes and the percent', () => {
    const view = voiceInstallView(snap({ state: 'installing', stepName: 'Getting the speaking model', bytesDone: 600_000_000, bytesTotal: 1_200_000_000 }));
    expect(view).toEqual({ phase: 'running', percent: 50, line: 'Getting the speaking model · 0.6 of 1.2 GB' });
  });
  it('failed: B’s own sentence, never one made up here', () => {
    expect(voiceInstallView(snap({ state: 'failed', error: 'The download could not finish. Check the internet and try again.' })))
      .toMatchObject({ phase: 'failed', line: 'The download could not finish. Check the internet and try again.' });
  });
  it('installed (Nakama’s own or the library’s) is ready', () => {
    expect(voiceInstallView(snap({ installed: true, source: 'library' })).phase).toBe('ready');
  });
});

describe('the one store', () => {
  beforeEach(() => { vi.useFakeTimers(); useVoiceInstallStore.setState({ snapshot: null, error: null }); api.get.mockReset(); api.start.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('start answers at once and is followed until the install is done', async () => {
    api.start.mockResolvedValue(snap({ state: 'installing', bytesTotal: 10, bytesDone: 1 }));
    api.get.mockResolvedValueOnce(snap({ state: 'installing', bytesTotal: 10, bytesDone: 5 }))
      .mockResolvedValueOnce(snap({ state: 'done', installed: true, source: 'nakama' }));
    await useVoiceInstallStore.getState().start();
    expect(useVoiceInstallStore.getState().snapshot?.state).toBe('installing');
    await vi.advanceTimersByTimeAsync(VOICE_INSTALL_POLL_MS);
    expect(useVoiceInstallStore.getState().snapshot?.bytesDone).toBe(5);
    await vi.advanceTimersByTimeAsync(VOICE_INSTALL_POLL_MS);
    expect(useVoiceInstallStore.getState().snapshot?.installed).toBe(true);
    await vi.advanceTimersByTimeAsync(VOICE_INSTALL_POLL_MS * 3);
    expect(api.get).toHaveBeenCalledTimes(2); // stopped following once it ended
  });

  it('a failure lands in the snapshot (retry is start again); a daemon that cannot be asked is a separate error', async () => {
    api.start.mockResolvedValueOnce(snap({ state: 'failed', error: 'Stopped.' }));
    await useVoiceInstallStore.getState().start();
    expect(voiceInstallView(useVoiceInstallStore.getState().snapshot!).phase).toBe('failed');
    api.start.mockRejectedValueOnce(new Error('unreachable'));
    await useVoiceInstallStore.getState().start();
    expect(useVoiceInstallStore.getState().error).toBe('unreachable');
  });
});

it('the install’s steps read as the kit’s progress: done, the current one active or failed, then pending', async () => {
  const { installSteps } = await import('./progress.ts');
  expect(installSteps(snap({ state: 'installing', step: 'speech' })).map((s) => s.state)).toEqual(['done', 'done', 'active', 'pending', 'pending', 'pending']);
  expect(installSteps(snap({ state: 'failed', step: 'voices' })).map((s) => s.state)).toEqual(['done', 'done', 'done', 'failed', 'pending', 'pending']);
  expect(installSteps(snap({ installed: true, state: 'done' })).every((s) => s.state === 'done')).toBe(true);
});
