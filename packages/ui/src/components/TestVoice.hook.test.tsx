/** The Test voice hook's lifecycle (review finding 2): leaving the Voice field while a test is being
 *  synthesized or is playing disposes the speaker, stops its audio, releases the local audition (the mic gate) and
 *  lands no state update afterwards, whether the interrupted test then fails, succeeds or never settles. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  slots: [] as any[], cursor: 0, effects: [] as Array<() => void | (() => void)>, sets: [] as unknown[],
  speakers: [] as any[], onDispose: 'settle' as 'settle' | 'hang',
}));
// A minimal hook runtime: slots persist across renders of one mount; effects run on mount, their cleanups on unmount.
vi.mock('react', async (original) => {
  const slot = <T,>(make: () => T): T => { const i = h.cursor++; if (!(i in h.slots)) h.slots[i] = make(); return h.slots[i]; };
  return {
    ...(await original<typeof import('react')>()),
    useState: (init: unknown) => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
      return [h.slots[i], (next: unknown) => { h.sets.push(next); h.slots[i] = next; }];
    },
    useRef: (init: unknown) => slot(() => ({ current: init })),
    useCallback: (fn: unknown) => slot(() => fn),
    useEffect: (effect: () => void | (() => void)) => { slot(() => { h.effects.push(effect); return true; }); },
  };
});
// The speaker, modelled on PocketVoiceProvider: a test is synthesized, then plays; dispose cancels it. A cancelled
// synthesis rejects (its session closes); cancelled playback stops the audio and ends the line.
vi.mock('../avatar/speech/voice.ts', async (original) => ({
  ...(await original<typeof import('../avatar/speech/voice.ts')>()),
  PocketVoiceProvider: class {
    disposed = false; playing = false; calls = 0;
    private settle: { resolve(): void; reject(error: Error): void } | null = null;
    private start: (() => void) | undefined;
    constructor() { h.speakers.push(this); }
    speak(_text: string, _params: unknown, cb?: { onStart?: () => void }): Promise<void> {
      this.calls++; this.start = cb?.onStart;
      return new Promise<void>((resolve, reject) => { this.settle = { resolve, reject }; });
    }
    /** The first audio plays. */
    begin(): void { this.playing = true; this.start?.(); }
    /** The line ends by itself. */
    finish(): void { this.playing = false; this.settle?.resolve(); this.settle = null; }
    /** Synthesis fails by itself. */
    fail(message: string): void { this.settle?.reject(new Error(message)); this.settle = null; }
    cancel(): void {}
    dispose(): void {
      this.disposed = true;
      const wasPlaying = this.playing; this.playing = false;
      if (h.onDispose === 'hang') return;
      if (wasPlaying) this.settle?.resolve(); else this.settle?.reject(new Error('Voice session cancelled'));
      this.settle = null;
    }
  },
}));

import { useTestVoice, type TestVoice } from './TestVoice.tsx';
import { subscribeLocalAuditions } from '../voice/talkState.ts';

let cleanups: Array<() => void>;
const render = (): TestVoice => { h.cursor = 0; return useTestVoice(); };
function mount(): TestVoice {
  const hook = render();
  cleanups = h.effects.splice(0).map((effect) => effect()).filter((c): c is () => void => typeof c === 'function');
  return hook;
}
const unmount = (): void => { cleanups.splice(0).forEach((cleanup) => cleanup()); };
const gate = () => { let state!: { busy: boolean; error: string | null }; subscribeLocalAuditions((s) => { state = s; })(); return state; };
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => { h.slots = []; h.cursor = 0; h.effects = []; h.sets = []; h.speakers = []; h.onDispose = 'settle'; });
afterEach(() => { expect(gate()).toMatchObject({ busy: false, error: null }); });

it('mounted: the test runs loading, speaking, idle on one speaker, and holds the audition until the line ends', async () => {
  const hook = mount();
  hook.test({ voice: 'voice_owner' });
  expect(h.speakers).toHaveLength(1);
  expect(gate().busy).toBe(true);
  h.speakers[0].begin(); h.speakers[0].finish(); await flush();
  expect(h.sets).toEqual([{ phase: 'loading', error: null }, { phase: 'speaking', error: null }, { phase: 'idle', error: null }]);
  expect(render().state).toEqual({ phase: 'idle', error: null });
  expect(gate().busy).toBe(false);
  render().test({ voice: 'azelma' });
  expect(h.speakers).toHaveLength(1);
  expect(h.speakers[0].calls).toBe(2);
  h.speakers[0].fail('Voice is off'); await flush();
  expect(render().state).toEqual({ phase: 'idle', error: 'Voice is off' });
  unmount();
});

it('leaving during pending synthesis disposes the speaker, releases the audition and lands no update when the cancelled test then fails', async () => {
  const hook = mount();
  hook.test({ voice: 'voice_owner' });
  expect(gate().busy).toBe(true);
  const before = h.sets.length;
  unmount();
  expect(h.speakers[0].disposed).toBe(true);
  expect(gate().busy).toBe(false);
  await flush();
  expect(h.sets).toHaveLength(before);
  expect(h.sets.at(-1)).toEqual({ phase: 'loading', error: null });
});

it('leaving during playback disposes the speaker, stops its audio, releases the audition and lands no update when the line then ends', async () => {
  const hook = mount();
  hook.test({ voice: 'voice_owner' });
  h.speakers[0].begin();
  expect(h.speakers[0].playing).toBe(true);
  const before = h.sets.length;
  unmount();
  expect(h.speakers[0].disposed).toBe(true);
  expect(h.speakers[0].playing).toBe(false);
  expect(gate().busy).toBe(false);
  await flush();
  expect(h.sets).toHaveLength(before);
  expect(h.sets.at(-1)).toEqual({ phase: 'speaking', error: null });
});

it.each(['pending synthesis', 'playback'] as const)('leaving during %s releases the audition at once, even if the cancelled test never settles', async (when) => {
  h.onDispose = 'hang';
  const hook = mount();
  hook.test({ voice: 'voice_owner' });
  if (when === 'playback') h.speakers[0].begin();
  const before = h.sets.length;
  unmount();
  expect(h.speakers[0].disposed).toBe(true);
  expect(gate().busy).toBe(false);
  await flush();
  expect(h.sets).toHaveLength(before);
});

it('leaving with no test ever run disposes nothing and holds nothing', () => {
  mount(); unmount();
  expect(h.speakers).toHaveLength(0);
  expect(gate().busy).toBe(false);
});
