import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_RUN_LOG_KIND } from '@nakama/contracts/onboarding';
import {
  answerBrain, answerCompanion, answerMeet, answerName, answerStreamer, answerVoice, personaLater, personaMade, voiceAlready,
  type FirstRunDeps,
} from './actions.ts';

/** What every first-run answer does, and the one log line each writes (never what the user typed). */
let deps: { [K in keyof FirstRunDeps]: ReturnType<typeof vi.fn> };
beforeEach(() => {
  deps = {
    log: vi.fn(),
    saveUserName: vi.fn().mockResolvedValue({}),
    switchProfile: vi.fn(async (profile) => ({ profile })),
    saveCompanionCli: vi.fn().mockResolvedValue({}),
    startVoiceInstall: vi.fn().mockResolvedValue({}),
    chooseSpecies: vi.fn().mockResolvedValue({}),
    saveDefaultPersona: vi.fn().mockResolvedValue({}),
    completeOnboarding: vi.fn().mockResolvedValue({ completedAt: '2026-12-07T00:00:00.000Z' }),
    arriveOnboarding: vi.fn().mockResolvedValue({}),
    meetCompanion: vi.fn().mockResolvedValue({ brain: 'ready', said: 'Hi Sam!' }),
    turnPersonaOn: vi.fn().mockResolvedValue({}),
  };
});
const d = () => deps as unknown as FirstRunDeps;
const lines = () => deps.log.mock.calls.map((c) => c[0]);

describe('the name', () => {
  it('is stored trimmed, and its log line says only that one was given', async () => {
    expect(await answerName(d(), '  Sam ')).toBe('Sam');
    expect(deps.saveUserName).toHaveBeenCalledWith('Sam');
    expect(lines()).toEqual([{ step: 'name', event: 'answered', kind: 'given' }]);
    expect(JSON.stringify(lines())).not.toContain('Sam');
  });
  it('skipped (empty) stores no name: the neutral wording', async () => {
    expect(await answerName(d(), '   ')).toBeNull();
    expect(deps.saveUserName).toHaveBeenCalledWith(null);
    expect(lines()[0]).toMatchObject({ event: 'skipped' });
  });
  it('a failed save never keeps the user on the step', async () => {
    deps.saveUserName.mockRejectedValue(new Error('down'));
    expect(await answerName(d(), 'Sam')).toBeNull();
    expect(lines()[0]).toEqual({ step: 'name', event: 'failed', reason: 'down' });
  });
});

it('streamer yes and no set the profile the first run keeps', async () => {
  expect(await answerStreamer(d(), true)).toBe('streamer');
  expect(await answerStreamer(d(), false)).toBe('desktop');
  expect(deps.switchProfile.mock.calls).toEqual([['streamer'], ['desktop']]);
  expect(lines().map((l) => l.kind)).toEqual(['streamer', 'desktop']);
});

describe('the brain', () => {
  it('the clicked CLI is stored as companionCli', async () => {
    await answerBrain(d(), 'codex');
    expect(deps.saveCompanionCli).toHaveBeenCalledWith({ cli: 'codex', model: null, effort: null });
    expect(lines()).toEqual([{ step: 'brain', event: 'answered', kind: 'codex' }]);
  });
  it('none: nothing stored, logged as a skip', async () => {
    await answerBrain(d(), null);
    expect(deps.saveCompanionCli).not.toHaveBeenCalled();
    expect(lines()).toEqual([{ step: 'brain', event: 'skipped', kind: 'no-brain' }]);
  });
});

describe('the voice', () => {
  it('yes starts the install in the background', async () => {
    await answerVoice(d(), true);
    expect(deps.startVoiceInstall).toHaveBeenCalledTimes(1);
    expect(lines()).toEqual([{ step: 'voice', event: 'answered', kind: 'install' }]);
  });
  it('no is text mode: nothing starts', async () => {
    await answerVoice(d(), false);
    expect(deps.startVoiceInstall).not.toHaveBeenCalled();
    expect(lines()).toEqual([{ step: 'voice', event: 'skipped', kind: 'text-mode' }]);
  });
  it('a start that fails is logged with its reason and never stops the flow', async () => {
    deps.startVoiceInstall.mockRejectedValue(new Error('The download stopped.'));
    await expect(answerVoice(d(), true)).resolves.toBeUndefined();
    expect(lines()[1]).toEqual({ step: 'voice', event: 'failed', reason: 'The download stopped.' });
  });
  it('a voice already here is logged as such', () => {
    voiceAlready(d(), 'ready');
    expect(lines()).toEqual([{ step: 'voice', event: 'answered', kind: 'already-ready' }]);
  });
});

it('the companion clicked is chosen', async () => {
  await answerCompanion(d(), 'fox');
  expect(deps.chooseSpecies).toHaveBeenCalledWith('fox');
  expect(lines()).toEqual([{ step: 'companion', event: 'answered', kind: 'fox' }]);
});

it('the first persona becomes the default; Set up later is a skip', async () => {
  await personaMade(d(), 'ember');
  expect(deps.saveDefaultPersona).toHaveBeenCalledWith('ember');
  personaLater(d());
  expect(lines().map((l) => l.event)).toEqual(['answered', 'skipped']);
});

describe('the ending', () => {
  it('Yes finishes, marks the arrival seen, says hello in the bubble and turns the persona on', async () => {
    const state = await answerMeet(d(), true, 'ember');
    expect(state.completedAt).toBeTruthy();
    expect(deps.completeOnboarding).toHaveBeenCalledTimes(1);
    expect(deps.arriveOnboarding).toHaveBeenCalledTimes(1);
    expect(deps.meetCompanion).toHaveBeenCalledTimes(1);
    expect(deps.turnPersonaOn).toHaveBeenCalledWith('ember');
    expect(deps.completeOnboarding.mock.invocationCallOrder[0]).toBeLessThan(deps.turnPersonaOn.mock.invocationCallOrder[0]!);
  });
  it('Later finishes and lands on the Overview: no hello, nothing turned on', async () => {
    await answerMeet(d(), false, 'ember');
    expect(deps.completeOnboarding).toHaveBeenCalledTimes(1);
    expect(deps.meetCompanion).not.toHaveBeenCalled();
    expect(deps.turnPersonaOn).not.toHaveBeenCalled();
    expect(lines()).toEqual([{ step: 'meet', event: 'skipped', kind: 'later' }]);
  });
  it('Yes with no brain says it needs one in the bubble and starts nothing (no CLI is launched on the user’s behalf)', async () => {
    deps.meetCompanion.mockResolvedValue({ brain: 'none', said: 'I need a brain to talk.' });
    await answerMeet(d(), true, 'ember');
    expect(deps.meetCompanion).toHaveBeenCalledTimes(1);
    expect(deps.turnPersonaOn).not.toHaveBeenCalled();
  });
  it('Yes with no persona still says hello (it needs a brain, or it is waking up)', async () => {
    await answerMeet(d(), true, null);
    expect(deps.meetCompanion).toHaveBeenCalledTimes(1);
    expect(deps.turnPersonaOn).not.toHaveBeenCalled();
  });
  it('a hello that fails after the finish is logged and the user still lands', async () => {
    deps.turnPersonaOn.mockRejectedValue(new Error('no brain'));
    await expect(answerMeet(d(), true, 'ember')).resolves.toBeTruthy();
    expect(lines().at(-1)).toEqual({ step: 'meet', event: 'failed', reason: 'no brain' });
  });
});

it('every kind the actions log is a token the daemon accepts', async () => {
  await answerName(d(), 'x'); await answerStreamer(d(), true); await answerBrain(d(), 'claude'); await answerVoice(d(), false);
  await answerCompanion(d(), 'dragon'); await personaMade(d(), 'p'); await answerMeet(d(), true, 'p'); voiceAlready(d(), 'running');
  for (const l of lines()) if (l.kind) expect(l.kind).toMatch(FIRST_RUN_LOG_KIND);
});
