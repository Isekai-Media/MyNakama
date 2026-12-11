/** The Open CLI header's microphone (test round 2026-11-23, F3): one icon button, lit while the mic is on, that says
 *  why it cannot be pressed; and the notices under the header, drawn only when there is something to say. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  talk: null as unknown as Record<string, unknown>,
  renderers: null as null | { renderers: { id: string; source: string; since: number }[] },
  start: vi.fn(), stop: vi.fn(),
}));
vi.mock('./voiceCli.ts', async original => ({ ...await original<typeof import('./voiceCli.ts')>(), useRendererState: () => h.renderers }));
vi.mock('../avatar/speech/stt.ts', () => ({ createSttProvider: vi.fn() }));
vi.mock('../voice/talkState.ts', () => ({ useTalk: Object.assign(() => h.talk, { getState: () => h.talk }), startTalk: h.start, stopTalk: h.stop }));
vi.mock('../voice/TalkStartChoices.tsx', () => ({ TalkStartChoices: 'choices' }));
const g2 = vi.hoisted(() => ({ block: null as null | { action: string; reason: string; to: string } }));
vi.mock('../voice/micRule.tsx', async original => ({ ...await original<typeof import('../voice/micRule.tsx')>(), useMicInstallBlock: () => g2.block }));
import { IconBtn } from '@nakama/kit';
import { VOICE_NOT_INSTALLED_REASON } from '@nakama/contracts/voice';
import { InstallVoiceLink, MIC_INSTALL_BLOCK } from '../voice/micRule.tsx';
import { NO_PERSONA_LINE, POOL_NO_PERSONA_TEXT, TalkMic, TalkNotices, micControl, talkErrorLine } from './TalkMic.tsx';

function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const READY = {
  micOn: false, starting: false, activityReady: true, waiting: null,
  voice: { mode: 'on', changing: false, error: null, replies: [], library: true },
  gate: { known: true, running: true, held: false, personaId: 'tovar' },
  view: { state: 'off', heard: '', reply: '', turnMs: 0, error: null },
};
const button = () => elements(TalkMic({ personaId: 'tovar' })).find(n => n.type === IconBtn);
beforeEach(() => { g2.block = null; h.talk = structuredClone(READY); h.renderers = null; h.start.mockReset(); h.stop.mockReset(); });

it('is one icon button: off and pressable when the companion can be talked to, lit and saying its state while the mic is on', () => {
  expect(button().props).toMatchObject({ icon: 'micOff', 'aria-pressed': false, disabled: false, variant: 'secondary', label: 'Mic off. Press to talk to the running companion' });
  h.talk = { ...READY, micOn: true, view: { ...READY.view, state: 'listening' } };
  expect(button().props).toMatchObject({ icon: 'mic', 'aria-pressed': true, disabled: false, variant: 'primary' });
  expect(text(elements(TalkMic({ personaId: 'tovar' })).find(n => n.props?.role === 'status'))).toBe('Listening');
});

it('a press turns the mic on, and a press while it is on turns it off', async () => {
  const onTalking = vi.fn();
  h.start.mockImplementation(() => { h.talk = { ...READY, micOn: true }; return Promise.resolve(); });
  elements(TalkMic({ personaId: 'tovar', onTalking })).find(n => n.type === IconBtn).props.onClick();
  await Promise.resolve();
  expect(h.start).toHaveBeenCalledTimes(1);
  expect(onTalking).toHaveBeenCalledWith(true);
  button().props.onClick();
  expect(h.stop).toHaveBeenCalledTimes(1);
});

it('says why it cannot be pressed in its tooltip, since no strip says it any more', () => {
  const off = (over: Record<string, unknown>, personaId = 'tovar') => micControl({ ...READY, ...over } as never, personaId);
  expect(off({ gate: { ...READY.gate, running: false } })).toMatchObject({ disabled: true, label: 'Mic off: Start the persona before talking' });
  expect(off({ voice: { ...READY.voice, mode: 'off' } })).toMatchObject({ disabled: true, label: 'Mic off: Start voice before talking' });
  expect(off({ activityReady: false })).toMatchObject({ disabled: true, label: 'Mic off: Waiting for the speech connection' });
  expect(off({}, 'brisa')).toMatchObject({ disabled: true, label: 'Mic off: Talk speaks to tovar; open its CLI page to talk' });
  expect(off({ starting: true })).toMatchObject({ disabled: true, label: 'Checking the mic' });
  // On, it can always be turned off, whatever else is wrong.
  expect(off({ micOn: true, gate: { ...READY.gate, running: false } })).toMatchObject({ disabled: false, on: true });
});

it('the notices draw nothing while there is nothing to say', () => {
  expect(TalkNotices({ personaId: 'tovar' })).toBeNull();
  h.renderers = { renderers: [{ id: 'r1', source: 'overlay', since: 1 }] };
  expect(TalkNotices({ personaId: 'tovar' })).toBeNull();
});

it('the notices say that nobody can hear the voice, the speech that waits, the words heard, an error, and who to talk to', () => {
  h.renderers = { renderers: [] };
  expect(text(TalkNotices({}))).toMatch(/Nobody can hear the dragon.*Listen.*OBS scene/);
  h.renderers = null;
  h.talk = { ...READY, micOn: true, waiting: 'Speech is waiting for the voice', view: { ...READY.view, heard: 'hello there', reply: 'hi' } };
  // The words heard and the reply moved to the words module, TalkWords.
  expect(text(TalkNotices({}))).toBe('Speech is waiting for the voice.');
  h.talk = { ...READY, view: { ...READY.view, heard: 'old words', error: 'The microphone was refused' } };
  expect(text(TalkNotices({}))).toBe('The microphone was refused'); // words from a talk that ended are not kept on screen
  h.talk = { ...READY, gate: { known: true, running: false, held: false, personaId: null } };
  expect(elements(TalkNotices({ personaId: 'tovar' })).some(n => n.type === 'choices')).toBe(true);
});

// No starter persona ships: the voice pool's refusal with no persona On is a plain line, never its raw text.
it('a talk refused because no persona is On reads as one plain line; the Brain reason is kept when it did not start', () => {
  h.talk = { ...READY, view: { ...READY.view, error: `converse failed (409): ${POOL_NO_PERSONA_TEXT}` } };
  expect(text(TalkNotices({}))).toBe(NO_PERSONA_LINE);
  expect(text(TalkNotices({}))).not.toContain(POOL_NO_PERSONA_TEXT);
  expect(talkErrorLine(`${POOL_NO_PERSONA_TEXT}: the Brain did not start. spawn codex ENOENT`)).toBe("Your persona's brain did not start. spawn codex ENOENT");
  expect(talkErrorLine('The microphone was refused')).toBe('The microphone was refused');
});

it('G2: without the voice engine the header mic cannot be turned on, says why, and offers Install voice engine (Settings › Voice)', () => {
  g2.block = MIC_INSTALL_BLOCK;
  const nodes = elements(TalkMic({ personaId: 'tovar' }));
  expect(nodes.find(n => n.type === IconBtn).props).toMatchObject({ disabled: true, 'aria-pressed': false, label: `Mic off: ${VOICE_NOT_INSTALLED_REASON}` });
  expect(nodes.filter(n => n.type === InstallVoiceLink)).toHaveLength(1);
  // The rule comes before every other reason, and a mic that is on can still be turned off.
  expect(micControl({ ...READY, gate: { ...READY.gate, running: false } } as never, 'tovar', MIC_INSTALL_BLOCK)).toMatchObject({ disabled: true, label: `Mic off: ${VOICE_NOT_INSTALLED_REASON}` });
  expect(micControl({ ...READY, micOn: true } as never, 'tovar', MIC_INSTALL_BLOCK)).toMatchObject({ disabled: false, on: true });
  g2.block = null;
  expect(elements(TalkMic({ personaId: 'tovar' })).some(n => n.type === InstallVoiceLink)).toBe(false);
});
