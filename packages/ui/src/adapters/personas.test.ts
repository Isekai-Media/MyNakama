/** The persona card adapter: what `components/PersonaCard.tsx` worked out (its tests, ported), plus slices A and B. */
import { describe, expect, it } from 'vitest';
import type { BrainLoad } from '../api/brainLoad.ts';
import { EMPTY_TALK, type TalkSnapshot } from '../voice/talkController.ts';
import { personaCardView, personaCliLabel, personaMic, warmupLine, type PersonaCardInput } from './personas.ts';

const persona = { id: 'host', name: 'Host', displayName: '', enabled: false, cli: { command: 'claude', args: [] }, cooldowns: { perPersonaSeconds: 1 }, filters: { respondToMentions: [] } } as any;
const read = (choice: unknown) => ({ status: 'read', choice }) as any;
const codexBrain = { ...persona, brain: { provider: 'codex', model: 'gpt-6.1-sol', effort: 'low' } };
const input = (over: Partial<PersonaCardInput> = {}): PersonaCardInput => ({ persona, settingsBrain: read(null), runtime: undefined, warmup: undefined, load: null, turningOn: false, ...over });
const load = (over: Partial<BrainLoad> = {}): BrainLoad => ({ v: 1, loaded: true, holding: [], seats: [{ id: 'data', step: 'ready', text: 'checked in and ready', forMs: 1_000, late: false }], voice: 'waiting', ...over });

describe('the CLI label (round 1 A): the brain the persona runs, never the raw legacy command', () => {
  it('a persona switched from Claude to Codex shows Codex, stopped or running (2026-11-10)', () => {
    expect(personaCliLabel(codexBrain, read(null))).toBe('Codex CLI');
    expect(personaCliLabel(codexBrain, read({ cli: 'claude', model: null, effort: null }))).toBe('Codex CLI');
  });
  it('"Use Settings brain" shows the Settings provider; with nothing saved, its own CLI by name', () => {
    expect(personaCliLabel(persona, read({ cli: 'codex', model: null, effort: null }))).toBe('Codex CLI');
    expect(personaCliLabel(persona, read(null))).toBe('Claude Code');
  });
  it('while the Settings brain is still being read an inheriting card names no CLI; unreadable says so (review round 1)', () => {
    expect(personaCliLabel(persona, { status: 'reading' } as any)).toBe('…');
    expect(personaCliLabel(codexBrain, { status: 'reading' } as any)).toBe('Codex CLI');
    expect(personaCliLabel(persona, { status: 'unavailable' } as any)).toBe('Unavailable');
    expect(personaCliLabel(codexBrain, { status: 'unavailable' } as any)).toBe('Codex CLI');
  });
  it('a command Nakama does not manage is shown as written; an empty one as a dash', () => {
    expect(personaCliLabel({ ...persona, cli: { command: 'my-bot', args: [] } }, read(null))).toBe('my-bot');
    expect(personaCliLabel({ ...persona, cli: { command: '', args: [] } }, read(null))).toBe('—');
  });
  it('the card carries that label as its CLI fact, and the display name falls back to the name', () => {
    const v = personaCardView(input({ persona: codexBrain }));
    expect(v.persona.cli.command).toBe('Codex CLI');
    expect(v.persona.displayName).toBe('Host');
  });
});

describe('the warm-up line (round 1 C)', () => {
  it('nothing for none; warming is a status; a failure is an alert in the daemon’s words; ready speaks only with a remark', () => {
    expect(warmupLine(undefined)).toBeNull();
    expect(warmupLine({ status: 'warming' })).toEqual({ text: 'Warming up…', failed: false });
    expect(warmupLine({ status: 'failed', detail: 'The CLI did not reply in time.' })).toEqual({ text: 'The CLI did not reply in time.', failed: true });
    expect(warmupLine({ status: 'ready' })).toBeNull();
    expect(warmupLine({ status: 'ready', detail: 'No Nakama window was open to speak the greeting.' })).toEqual({ text: 'No Nakama window was open to speak the greeting.', failed: false });
  });
  it('on the card: warming is muted, a failed warm-up is the error line', () => {
    const running = { state: 'running' as const };
    expect(personaCardView(input({ runtime: running, warmup: { status: 'warming' } }))).toMatchObject({ detail: 'Warming up…', detailTone: 'muted' });
    expect(personaCardView(input({ runtime: running, warmup: { status: 'failed', detail: 'x' } }))).toMatchObject({ detail: 'x', detailTone: 'error' });
  });
});

describe('the power and the spool-up (slice A)', () => {
  it('a stopped persona is off, with no seats and the voice off, whatever the load route says', () => {
    const v = personaCardView(input({ load: load() }));
    expect(v).toMatchObject({ state: 'stopped', voice: 'off' });
    expect(v.seats.map((s) => [s.label, s.step])).toEqual([['Brain', null], ['Chat', null], ['Data Scientist', null]]);
    expect(v.pid).toBeUndefined();
  });
  it('a manually running persona is running even if its saved flag is false, and shows its pid', () => {
    expect(personaCardView(input({ runtime: { state: 'running', pid: 4242 } }))).toMatchObject({ state: 'running', pid: 4242 });
  });
  it('this screen’s own turn-on shows as starting', () => {
    expect(personaCardView(input({ turningOn: true })).state).toBe('spawning');
  });
  it('the persona that is on carries the seats and the voice: waiting until it speaks, then spoke', () => {
    const on = { state: 'running' as const };
    expect(personaCardView(input({ runtime: on, load: load() }))).toMatchObject({ voice: 'waiting' });
    // Brain topology S3: always Brain, Chat and Data Scientist, each at its own step.
    expect(personaCardView(input({ runtime: on, load: load() })).seats.map((s) => [s.label, s.step])).toEqual([['Brain', null], ['Chat', null], ['Data Scientist', 'ready']]);
    expect(personaCardView(input({ runtime: on, load: load({ voice: 'spoke' }) })).voice).toBe('spoke');
    expect(personaCardView(input({ runtime: on, load: null }))).toMatchObject({ voice: 'off' });
    expect(personaCardView(input({ runtime: on, load: null })).seats.map((s) => [s.label, s.step]).every(([, step]) => step === null)).toBe(true);
  });
  it('a voice that never spoke (fix round): unheard, with its warning line, Ready on the steps', () => {
    const on = { state: 'running' as const };
    expect(personaCardView(input({ runtime: on, load: { ...load(), voiceUnheard: true } }))).toMatchObject({ voice: 'unheard', detail: 'The voice has not spoken yet.', detailTone: 'warning' });
    // The daemon gave up on it (the warm-up failed or spoke nowhere): off while on, checked in. Same.
    expect(personaCardView(input({ runtime: on, load: load({ voice: 'off' }) }))).toMatchObject({ voice: 'unheard', detailTone: 'warning' });
    // A failed warm-up keeps its own line, which outranks the warning.
    expect(personaCardView(input({ runtime: on, load: load({ voice: 'off' }), warmup: { personaId: 'host', status: 'failed', detail: 'Warm-up failed: x.' } as never })).detailTone).toBe('error');
  });
  it('stream mode off: Chat left at starting after the hello is not a warning, and the steps are ready', () => {
    const on = { state: 'running' as const };
    const live = load({
      voice: 'spoke',
      seats: [
        { id: 'brain', step: 'ready', text: 'checked in and ready', forMs: 1, late: false },
        { id: 'chat', step: 'starting', text: 'starting its CLI', forMs: 1, late: true },
        { id: 'data', step: 'ready', text: 'checked in and ready', forMs: 1, late: false },
      ],
    });
    const quiet = personaCardView(input({ runtime: on, load: live, streamingNow: false }));
    expect(quiet.detail).toBeUndefined();
    expect(quiet.voice).toBe('spoke');
    expect(quiet.seats.map((s) => s.step)).toEqual(['ready', 'ready', 'ready']);
    expect(personaCardView(input({ runtime: on, load: live })).detail).toMatch(/Chat did not check in/);
    expect(personaCardView(input({ runtime: on, load: live, streamingNow: true })).detail).toMatch(/Chat did not check in/);
  });
  it('a seat holding things up is its warning line; a process error outranks it', () => {
    const late = load({ loaded: false, holding: ['data'], seats: [{ id: 'data', step: 'briefed', text: 'has its brief, waiting for its check-in', forMs: 52_000, late: true }] });
    expect(personaCardView(input({ runtime: { state: 'running' }, load: late }))).toMatchObject({ detail: 'Held up by Data Scientist: has its brief, waiting for its check-in.', detailTone: 'warning' });
    expect(personaCardView(input({ runtime: { state: 'error', detail: 'The CLI exited (code 1).' }, load: late }))).toMatchObject({ detail: 'The CLI exited (code 1).', detailTone: 'error' });
  });
});

describe('the mic (slice B)', () => {
  const talk = (over: Partial<TalkSnapshot> = {}): TalkSnapshot => ({ ...EMPTY_TALK, activityReady: true, voice: { mode: 'on', output: 'here' } as any, gate: { personaId: 'host', known: true, running: true, held: false }, ...over });
  it('the conversation persona’s card holds the one mic: off and ready to press, then on', () => {
    expect(personaMic('host', talk(), true)).toEqual({ micOn: false, micDisabled: false, micHint: 'Talk to your companion' });
    expect(personaMic('host', talk({ micOn: true }), true)).toMatchObject({ micOn: true, micDisabled: false });
  });
  it('any other card’s mic is off and says why', () => {
    expect(personaMic('ember', talk({ micOn: true }), true)).toEqual({ micOn: false, micDisabled: true, micHint: 'The mic talks to the persona that is on' });
    expect(personaMic('ember', talk({ gate: { known: true, running: false, held: true } }), true).micHint).toBe('Start the persona before talking');
  });
  it('a mic that cannot start yet says the talk store’s own reason', () => {
    expect(personaMic('host', talk({ gate: { personaId: 'host', known: true, running: true, held: true } }), true)).toMatchObject({ micDisabled: true, micHint: 'Replies paused until the self-check passes' });
  });
  it('with no mic owner in this window the mic cannot be used here', () => {
    expect(personaMic('host', talk(), false)).toMatchObject({ micOn: false, micDisabled: true });
  });
});
