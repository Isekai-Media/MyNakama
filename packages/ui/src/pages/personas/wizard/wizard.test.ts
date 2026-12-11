/** The new persona flow (ruling 1): a registry of steps in order, ONE draft in memory, Confirm the only
 *  save, and a `guide` hook that is optional and renders nothing today. */
import { expect, it, vi } from 'vitest';
vi.mock('./stepFields.tsx', () => ({ GeneralStep: () => null, AgentStep: () => null, VoiceStep: () => null, CompanionStep: () => null, MemoryStep: () => null, ConfirmStep: () => null }));
import { WIZARD_STEPS, stepSummaries, type WizardStep } from './steps.ts';
import { createPayload, confirmDraft, PERSONALITY_MAX_CHARS, PersonalityNotSavedError, startDraft, withName, withPersonality, type WizardDraft } from './draft.ts';
import { canAdvance, canConfirm, currentStep, progressSteps, startState, wizardReducer, type WizardState } from './wizardState.ts';
import { StepGuide } from './StepGuide.tsx';

const COOLDOWNS = { perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 };
const steps: readonly WizardStep[] = WIZARD_STEPS;
const named = (): WizardDraft => withName(startDraft(COOLDOWNS), 'Sable');
const run = (state: WizardState, ...actions: Parameters<typeof wizardReducer>[1][]) => actions.reduce(wizardReducer, state);

it('the steps run General → Agent → Voice → Preferred companion → Memory → Confirm', () => {
  expect(steps.map((s) => s.id)).toEqual(['general', 'agent', 'voice', 'companion', 'memory', 'confirm']);
  expect(steps.map((s) => s.title)).toEqual(['General', 'Agent', 'Voice', 'Preferred companion', 'Memory', 'Confirm']);
});

it('Confirm is the only step that saves, and it is the last', () => {
  expect(steps.filter((s) => s.commits).map((s) => s.id)).toEqual(['confirm']);
  expect(steps[steps.length - 1]!.commits).toBe(true);
});

it('a step’s guide hook is optional, and the guide renders nothing whatever it is handed', () => {
  expect(steps.every((s) => s.guide === undefined || typeof s.guide === 'object')).toBe(true);
  expect(StepGuide({})).toBeNull();
  expect(StepGuide({ guide: { line: 'Hi! What should we call you?', companionCue: 'wave' } })).toBeNull();
});

it('General holds Next until there is a name; the other steps are valid as they start', () => {
  const empty = startState(startDraft(COOLDOWNS));
  expect(canAdvance(empty)).toBe(false);
  expect(run(empty, { type: 'next' }).index).toBe(0);
  const state = startState(named());
  expect(canAdvance(state)).toBe(true);
  for (const s of steps.slice(1)) expect(s.isValid(state.draft)).toBe(true);
});

it('Next and Back walk the steps; the progress shows done, active and pending', () => {
  let state = run(startState(named()), { type: 'next' }, { type: 'next' });
  expect(currentStep(state).id).toBe('voice');
  expect(progressSteps(state).map((s) => s.state)).toEqual(['done', 'done', 'active', 'pending', 'pending', 'pending']);
  state = run(state, { type: 'back' });
  expect(currentStep(state).id).toBe('agent');
  expect(run(startState(named()), { type: 'back' }).index).toBe(0);
});

it('Confirm’s edit link goes back to that step, and its Next returns straight to Confirm', () => {
  let state = run(startState(named()), { type: 'next' }, { type: 'next' }, { type: 'next' }, { type: 'next' }, { type: 'next' });
  expect(currentStep(state).id).toBe('confirm');
  expect(canAdvance(state)).toBe(false);
  expect(canConfirm(state)).toBe(true);
  state = run(state, { type: 'goTo', id: 'voice' });
  expect(currentStep(state).id).toBe('voice');
  expect(state.returnToConfirm).toBe(true);
  state = run(state, { type: 'next' });
  expect(currentStep(state).id).toBe('confirm');
  expect(run(startState(named()), { type: 'goTo', id: 'memory' }).index).toBe(0); // never forward past a step
});

it('Confirm will not save when an edit left the name empty', () => {
  let state = run(startState(named()), { type: 'next' }, { type: 'next' }, { type: 'next' }, { type: 'next' }, { type: 'next' });
  state = run(state, { type: 'edit', draft: withName(state.draft, '  ') });
  expect(canConfirm(state)).toBe(false);
});

it('every step but Confirm has a line on Confirm', () => {
  const draft = { ...named(), brainLabel: 'Claude', companion: { id: 'fox', label: 'Fox' } };
  expect(stepSummaries(draft).map((s) => [s.id, s.line])).toEqual([
    ['general', 'Sable'], ['agent', 'Claude'], ['voice', 'The default voice'], ['companion', 'Fox'],
    ['memory', 'Keeps its own notes, does not recognise viewers'],
  ]);
});

it('the payload is what changed, with @<name> as the mention and no reply markers', () => {
  const payload = createPayload(named());
  expect(payload.name).toBe('Sable');
  expect(payload.displayName).toBe('Sable');
  expect(payload.filters).toEqual({ respondToMentions: ['@Sable'] });
  expect('responseFormat' in payload).toBe(false);
  expect('enabled' in payload).toBe(false);
});

it('nothing is written before Confirm; Confirm creates, then the companion, then reads the list', async () => {
  const calls: string[] = [];
  const deps = {
    create: vi.fn(async () => { calls.push('create'); return { id: 'sable' } as never; }),
    chooseCompanion: vi.fn(async () => { calls.push('companion'); }),
    currentCompanion: 'dragon',
    refresh: vi.fn(async () => { calls.push('refresh'); }),
  };
  run(startState(named()), { type: 'next' }, { type: 'next' }, { type: 'next' }, { type: 'next' }, { type: 'next' });
  expect(calls).toEqual([]);
  await confirmDraft({ ...named(), companion: { id: 'fox', label: 'Fox' } }, deps);
  expect(calls).toEqual(['create', 'companion', 'refresh']);
  calls.length = 0;
  await confirmDraft({ ...named(), companion: { id: 'dragon', label: 'Dragon' } }, deps);
  expect(calls).toEqual(['create', 'refresh']);
});

it('a refused create writes nothing else', async () => {
  const deps = { create: vi.fn(async () => { throw new Error('already_exists'); }), chooseCompanion: vi.fn(), currentCompanion: null, refresh: vi.fn() };
  await expect(confirmDraft({ ...named(), companion: { id: 'fox', label: 'Fox' } }, deps)).rejects.toThrow('already_exists');
  expect(deps.chooseCompanion).not.toHaveBeenCalled();
  expect(deps.refresh).not.toHaveBeenCalled();
});

it('a host may leave a step out (the first run: Voice until a voice is installed); the order stays, Confirm stays', () => {
  let state = startState(named(), ['voice']);
  expect(state.steps.map((s) => s.id)).toEqual(['general', 'agent', 'companion', 'memory', 'confirm']);
  expect(startState(named(), ['confirm' as never]).steps.at(-1)!.id).toBe('confirm'); // the saving step is never left out
  state = run(state, { type: 'next' }, { type: 'next' });
  expect(currentStep(state).id).toBe('companion');
  expect(progressSteps(state)).toHaveLength(5);
  state = run(state, { type: 'next' }, { type: 'next' });
  expect(currentStep(state).id).toBe('confirm');
  expect(canConfirm(state)).toBe(true);
  state = run(state, { type: 'goTo', id: 'agent' });
  state = run(state, { type: 'next' });
  expect(currentStep(state).id).toBe('confirm');
  expect(run(state, { type: 'goTo', id: 'voice' })).toBe(state); // a step left out cannot be reached
});

// The persona's personality. No field on the persona: the words go into
// its notes file once it exists, so they ride the brain's start-up brief.
const WITTY = 'Dry and witty. Teases the streamer gently, never cruel, and keeps every answer short.';

it('General takes an optional personality: empty is fine, past the cap holds Next, and Confirm shows its start', () => {
  const plain = startState(named());
  expect(plain.draft.personality).toBe('');
  expect(canAdvance(plain)).toBe(true);
  const witty = startState(withPersonality(named(), WITTY));
  expect(canAdvance(witty)).toBe(true);
  expect(stepSummaries(witty.draft)[0]).toEqual({ id: 'general', title: 'General', line: `Sable · ${WITTY.slice(0, 60)}…` });
  expect(canAdvance(startState(withPersonality(named(), 'x'.repeat(PERSONALITY_MAX_CHARS + 1))))).toBe(false);
  expect(canAdvance(startState(withPersonality(named(), 'x'.repeat(PERSONALITY_MAX_CHARS))))).toBe(true);
});

it('the personality is never part of the create payload (it is notes text, not a persona field)', () => {
  const payload = createPayload(withPersonality(named(), WITTY)) as Record<string, unknown>;
  expect(JSON.stringify(payload)).not.toContain('Dry and witty');
  expect('personality' in payload).toBe(false);
});

it('Confirm writes the personality into the new persona’s notes right after create, trimmed; none written when empty', async () => {
  const calls: string[] = [];
  const deps = {
    create: vi.fn(async () => { calls.push('create'); return { id: 'sable' } as never; }),
    chooseCompanion: vi.fn(async () => { calls.push('companion'); }),
    currentCompanion: 'dragon',
    refresh: vi.fn(async () => { calls.push('refresh'); }),
    savePersonality: vi.fn(async () => { calls.push('personality'); }),
  };
  await confirmDraft({ ...withPersonality(named(), `  ${WITTY}\n\n`), companion: { id: 'fox', label: 'Fox' } }, deps);
  expect(calls).toEqual(['create', 'personality', 'companion', 'refresh']);
  expect(deps.savePersonality).toHaveBeenCalledWith('sable', WITTY);
  calls.length = 0;
  deps.savePersonality.mockClear();
  await confirmDraft(withPersonality(named(), '   '), deps);
  expect(deps.savePersonality).not.toHaveBeenCalled();
  expect(calls).toEqual(['create', 'refresh']);
});

it('a personality that could not be saved still leaves the persona made, and says so with the persona it made', async () => {
  const deps = {
    create: vi.fn(async () => ({ id: 'sable' }) as never),
    chooseCompanion: vi.fn(async () => undefined),
    currentCompanion: 'dragon',
    refresh: vi.fn(async () => undefined),
    savePersonality: vi.fn(async () => { throw new Error('claudemd save 500'); }),
  };
  const err = await confirmDraft({ ...withPersonality(named(), WITTY), companion: { id: 'fox', label: 'Fox' } }, deps).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(PersonalityNotSavedError);
  expect((err as PersonalityNotSavedError).created).toEqual({ id: 'sable' });
  expect((err as Error).message).toContain('claudemd save 500');
  expect(deps.chooseCompanion).toHaveBeenCalledWith('fox');
  expect(deps.refresh).toHaveBeenCalled();
});
