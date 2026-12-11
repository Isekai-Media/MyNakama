/**
 * What each first-run answer DOES, apart from how it looks, so every path is tested without a page: the name
 * stored (or none), streamer or not, the brain chosen (or none), the voice install started (or not), the companion
 * chosen, the first persona made the default, and the ending's Yes and Later. Every answer writes one log line: the
 * step, the kind of answer, never what the user typed.
 */
import type { FirstRunLogLine, FirstRunStep } from '@nakama/contracts/onboarding';
import type { CompanionCliChoice } from '@nakama/contracts/cli';
import type { NakamaProfile } from '../../lib/profile.ts';

export interface FirstRunDeps {
  log: (line: FirstRunLogLine) => void;
  saveUserName: (name: string | null) => Promise<unknown>;
  switchProfile: (profile: NakamaProfile) => Promise<{ profile?: NakamaProfile | null }>;
  saveCompanionCli: (choice: CompanionCliChoice) => Promise<unknown>;
  startVoiceInstall: () => Promise<unknown>;
  chooseSpecies: (id: string) => Promise<unknown>;
  saveDefaultPersona: (id: string) => Promise<unknown>;
  completeOnboarding: () => Promise<{ completedAt: string | null }>;
  arriveOnboarding: () => Promise<unknown>;
  meetCompanion: () => Promise<{ brain: string; said: string }>;
  turnPersonaOn: (id: string) => Promise<unknown>;
}

const why = (err: unknown): string => (err instanceof Error && err.message ? err.message : 'unknown');

function failed(deps: FirstRunDeps, step: FirstRunStep, err: unknown): void {
  deps.log({ step, event: 'failed', reason: why(err) });
}

/** The name, trimmed; empty is a skip (no name, the neutral wording). The saved name, or null. A failed save never
 *  keeps the user here: the name can be given later in Settings. */
export async function answerName(deps: FirstRunDeps, raw: string): Promise<string | null> {
  const name = raw.trim().slice(0, 40) || null;
  try {
    await deps.saveUserName(name);
    deps.log({ step: 'name', event: name ? 'answered' : 'skipped', kind: name ? 'given' : 'none' });
    return name;
  } catch (err) {
    failed(deps, 'name', err);
    return null;
  }
}

/** Streamer or not: the profile the first run keeps until it finishes (the daemon makes the streamer's setup due). */
export async function answerStreamer(deps: FirstRunDeps, streamer: boolean): Promise<NakamaProfile> {
  const profile: NakamaProfile = streamer ? 'streamer' : 'desktop';
  const snapshot = await deps.switchProfile(profile).catch((err: unknown) => { failed(deps, 'streamer', err); throw err; });
  deps.log({ step: 'streamer', event: 'answered', kind: profile });
  return snapshot.profile ?? profile;
}

/** The brain: the CLI clicked (kept as `companionCli`, model and effort left to the CLI's own default), or none. */
export async function answerBrain(deps: FirstRunDeps, cli: CompanionCliChoice['cli'] | null): Promise<void> {
  if (!cli) {
    deps.log({ step: 'brain', event: 'skipped', kind: 'no-brain' });
    return;
  }
  try {
    await deps.saveCompanionCli({ cli, model: null, effort: null });
    deps.log({ step: 'brain', event: 'answered', kind: cli });
  } catch (err) {
    failed(deps, 'brain', err);
    throw err;
  }
}

/** The voice: yes starts B's install in the background and the flow goes on at once; no is text mode. A start that
 *  fails is logged and never stops the flow (the install stays offered). */
export async function answerVoice(deps: FirstRunDeps, yes: boolean): Promise<void> {
  if (!yes) {
    deps.log({ step: 'voice', event: 'skipped', kind: 'text-mode' });
    return;
  }
  deps.log({ step: 'voice', event: 'answered', kind: 'install' });
  try {
    await deps.startVoiceInstall();
  } catch (err) {
    failed(deps, 'voice', err);
  }
}

export async function answerCompanion(deps: FirstRunDeps, id: string): Promise<void> {
  try {
    await deps.chooseSpecies(id);
    deps.log({ step: 'companion', event: 'answered', kind: id.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40) });
  } catch (err) {
    failed(deps, 'companion', err);
    throw err;
  }
}

/** The first persona becomes the default one. A failed default is logged; the persona itself is made. */
export async function personaMade(deps: FirstRunDeps, id: string): Promise<void> {
  try {
    await deps.saveDefaultPersona(id);
    deps.log({ step: 'persona', event: 'answered', kind: 'created' });
  } catch (err) {
    failed(deps, 'persona', err);
  }
}

export function personaLater(deps: FirstRunDeps): void {
  deps.log({ step: 'persona', event: 'skipped', kind: 'later' });
}

/**
 * The ending. Both answers finish the first run (the daemon keeps streaming off) and mark the arrival seen, so the user
 * lands on the Overview with no card in between. Yes then says hello in the companion's bubble (by name, "waking up",
 * or that it needs a brain) and turns the persona On, which wakes its brain and its greeting. A failure after the
 * finish never keeps the user here: it is logged and the Overview's Start is still there.
 */
export async function answerMeet(deps: FirstRunDeps, yes: boolean, personaId: string | null): Promise<{ completedAt: string | null }> {
  const state = await deps.completeOnboarding().catch((err: unknown) => { failed(deps, 'meet', err); throw err; });
  await deps.arriveOnboarding().catch(() => undefined);
  deps.log({ step: 'meet', event: yes ? 'answered' : 'skipped', kind: yes ? 'meet-now' : 'later' });
  if (yes) {
    const met = await deps.meetCompanion().catch((err: unknown) => { failed(deps, 'meet', err); return null; });
    // With no brain the bubble says it needs one; the persona stays off, so no CLI starts that the user did not pick.
    if (personaId && met?.brain !== 'none') await deps.turnPersonaOn(personaId).catch((err: unknown) => failed(deps, 'meet', err));
  }
  return state;
}

/** The voice question was not asked: a voice is already here, or its install is already running or stopped. */
export function voiceAlready(deps: FirstRunDeps, phase: string): void {
  deps.log({ step: 'voice', event: 'answered', kind: `already-${phase}` });
}
