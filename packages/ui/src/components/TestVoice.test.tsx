/** Test voice: one fixed sentence in the voice it is handed, through the local audition, in this window
 *  only. It needs no persona, so it works with the persona Off, and it never starts a conversation turn. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({ converse: vi.fn(), command: vi.fn(), alert: vi.fn() }));
vi.mock('../api/avatar.ts', () => ({ postConverse: h.converse, postAvatarCommand: h.command, postAvatarAlert: h.alert }));

import { TEST_VOICE_IDLE, TEST_VOICE_LINE, TestVoiceButton, speakTestVoice, testVoiceParams, type TestVoiceState } from './TestVoice.tsx';
import { AUDITION_UNCERTAIN, LocalAuditionGate } from '../voice/talkState.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (n: any): string => typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '';

let gate: LocalAuditionGate;
let states: TestVoiceState[];
const fetched = vi.fn();
beforeEach(() => {
  vi.clearAllMocks(); gate = new LocalAuditionGate(); states = [];
  vi.stubGlobal('fetch', fetched);
});
const deps = (speak: (...args: any[]) => Promise<void>) => ({ begin: () => gate.begin(), speaker: { speak: vi.fn(speak) } });

it('speaks the one fixed sentence in the voice it is handed, with its dials, and holds the local audition until playback ends', async () => {
  let finish!: () => void;
  const d = deps((_text, _params, cb) => new Promise<void>((resolve) => { cb.onStart(); finish = resolve; }));
  const run = speakTestVoice({ voice: 'voice_owner', rate: 1.2, volume: 0.6, fx: 'radio' }, (s) => states.push(s), d);
  expect(d.speaker.speak).toHaveBeenCalledWith(TEST_VOICE_LINE, { voice: 'voice_owner', rate: 1.2, volume: 0.6, fx: 'radio' }, expect.anything());
  expect(gate.current.busy).toBe(true);
  expect(states.map((s) => s.phase)).toEqual(['loading', 'speaking']);
  finish(); await run;
  expect(gate.current.busy).toBe(false);
  expect(states.at(-1)).toEqual(TEST_VOICE_IDLE);
});

it('starts no conversation turn, no avatar command and no request of its own: only the speaker is called', async () => {
  await speakTestVoice({ voice: 'azelma' }, (s) => states.push(s), deps(async () => undefined));
  expect(h.converse).not.toHaveBeenCalled();
  expect(h.command).not.toHaveBeenCalled();
  expect(h.alert).not.toHaveBeenCalled();
  expect(fetched).not.toHaveBeenCalled();
});

it('a failure is a plain line, never silence, and the audition is released', async () => {
  await speakTestVoice({ voice: 'azelma' }, (s) => states.push(s), deps(async () => { throw new Error('Voice session unavailable'); }));
  expect(states.at(-1)).toEqual({ phase: 'idle', error: 'Voice session unavailable' });
  expect(gate.current).toMatchObject({ busy: false, error: null });
});

it('when the audition gate refuses (playback status lost), it says why and never calls the speaker', async () => {
  gate.begin().uncertain();
  const d = deps(async () => undefined);
  await speakTestVoice({ voice: 'azelma' }, (s) => states.push(s), d);
  expect(d.speaker.speak).not.toHaveBeenCalled();
  expect(states).toEqual([{ phase: 'idle', error: AUDITION_UNCERTAIN }]);
});

it('the test speaks the stored voice (the default when none is stored) with the saved rate, volume and effect', () => {
  expect(testVoiceParams({ enabled: true, provider: 'local', voiceId: 'voice_owner', rate: 1.3, volume: 0.5, fx: 'dream' }))
    .toEqual({ voice: 'voice_owner', rate: 1.3, volume: 0.5, fx: 'dream' });
  expect(testVoiceParams(undefined)).toEqual({ voice: 'azelma', rate: 1, volume: 1, fx: undefined });
});

it('the button says Test voice, says so while the engine loads and while it speaks, and shows an error as a line', () => {
  const onTest = vi.fn();
  const idle = elements(TestVoiceButton({ state: TEST_VOICE_IDLE, onTest }) as ReactElement<any>);
  const button = idle.find((n) => n.type === 'button')!;
  expect(text(button)).toBe('Test voice');
  expect(button.props.disabled).toBe(false);
  button.props.onClick();
  expect(onTest).toHaveBeenCalledTimes(1);
  const loading = elements(TestVoiceButton({ state: { phase: 'loading', error: null }, onTest }) as ReactElement<any>).find((n) => n.type === 'button')!;
  expect(text(loading)).toBe('Loading the voice…');
  expect(loading.props.disabled).toBe(true);
  const speaking = elements(TestVoiceButton({ state: { phase: 'speaking', error: null }, onTest }) as ReactElement<any>).find((n) => n.type === 'button')!;
  expect(text(speaking)).toBe('Speaking…');
  const failed = elements(TestVoiceButton({ state: { phase: 'idle', error: 'Voice is off' }, onTest }) as ReactElement<any>);
  expect(failed.find((n) => n.props?.role === 'alert')!.props.children).toBe('Voice is off');
});
