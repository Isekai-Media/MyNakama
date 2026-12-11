/**
 * Modules: the one vocabulary for "what does this install run". A profile (`settings.profile`) picks a module set;
 * the daemon's registry starts and stops them; everything else asks about a MODULE, never about the profile.
 *
 * The rule this file exists for: no surface and no service asks "which mode is this?". A nav item, a settings tab, a
 * panel, a banner or a tray line names the module it needs (`ModuleNeed`) and `surfaceShown` answers from the daemon's
 * own snapshot (`GET /api/profile`). A new streamer feature then costs one `needs:` line, and a third profile or a
 * module that runs on every profile (the plugin door) costs no new checks anywhere.
 *
 * Data and pure rules only. Copy for people (labels, sentences) stays in the UI.
 */
import type { ModuleStatus, NakamaProfile, ProfileSnapshot, StreamFacts } from './settings.js';

/** Every module the daemon registers, by the id that crosses the wire. The daemon's catalog, the UI's surfaces and
 *  the shell's presenter gate all read these; none repeats a string. */
export const MODULE_IDS = {
  streamerBot: 'streamer-bot',
  chatWatcher: 'chat-watcher',
  alerts: 'alerts',
  obsOverlay: 'obs-overlay',
  desktopPresenter: 'desktop-presenter',
  companionBrain: 'companion-brain',
  choreographer: 'choreographer',
} as const;
export type ModuleId = (typeof MODULE_IDS)[keyof typeof MODULE_IDS];

const ALL_MODULE_IDS: readonly string[] = Object.values(MODULE_IDS);
export function isModuleId(value: unknown): value is ModuleId {
  return typeof value === 'string' && ALL_MODULE_IDS.includes(value);
}

/**
 * Why a module that belongs to the profile is not running yet.
 * `first-run`: the first run has not finished. The desktop presenter is held this way so the companion never appears
 * on the desktop before it hatches; the daemon releases the hold when onboarding completes, and the shell needs no
 * rule of its own (its window follows `state === 'running'` and nothing else).
 */
const MODULE_HOLDS = ['first-run'] as const;
export type ModuleHold = (typeof MODULE_HOLDS)[number];

/** A module's status as the daemon reports it, with the hold when there is one. */
export type HeldModuleStatus = ModuleStatus & {
  /** Present only while the module belongs to the profile and is deliberately not started. */
  held?: ModuleHold;
};

/** One profile as a choice: whether this build offers it. The daemon answers; no UI flag, no shell twin. */
interface ProfileChoiceStatus {
  id: NakamaProfile;
  /** false = shown greyed out as not offered yet. A profile already saved keeps running whatever this says. */
  available: boolean;
}

/**
 * `GET /api/profile` as it is from this contract on. Both additions are optional on the wire because the window can
 * attach to a daemon that was already running (an older one): a missing `choices` means only `streamer` is offered,
 * and a missing `held` means not held.
 */
export type ProfileSnapshotV2 = Omit<ProfileSnapshot, 'modules'> & {
  modules: HeldModuleStatus[];
  choices?: ProfileChoiceStatus[];
};

/** A snapshot as a page holds it: undefined = not read from the daemon yet. */
export type KnownSnapshot = ProfileSnapshotV2 | ProfileSnapshot | undefined;

/** Whether a profile can be picked on this daemon. An older daemon (no `choices`) offers the streamer profile only. */
export function profileOffered(snapshot: KnownSnapshot, id: NakamaProfile): boolean {
  if (!snapshot) return false;
  const choices = (snapshot as ProfileSnapshotV2).choices;
  if (!choices) return id === 'streamer';
  return choices.some((choice) => choice.id === id && choice.available);
}

function statusOf(snapshot: KnownSnapshot, id: ModuleId): HeldModuleStatus | undefined {
  return snapshot?.modules.find((module) => module.id === id);
}

/**
 * Whether a module BELONGS to the install's profile: the question a surface asks. Not "is it running": a Streamer.bot
 * client that failed to connect still belongs to a streamer, and its tab is where they fix it.
 * False before the daemon has answered and before a profile is chosen, so nothing gated flashes on a desktop.
 */
export function moduleWanted(snapshot: KnownSnapshot, id: ModuleId): boolean {
  const profile = snapshot?.profile ?? null;
  if (profile === null) return false;
  // A daemon that serves the three facts answers from them: a streamer module belongs once the streamer is set up,
  // live or not (a set-up streamer who is off air still finds the Streamer tab); every other module belongs to all.
  const facts = snapshot?.facts;
  if (facts) return moduleBelongs(facts, id);
  return statusOf(snapshot, id)?.profiles.includes(profile) ?? false;
}

/** Whether a module is running right now: the question a service or a live indicator asks. */
export function moduleRunning(snapshot: KnownSnapshot, id: ModuleId): boolean {
  return statusOf(snapshot, id)?.state === 'running';
}

/** The hold on a module, if any. */
export function moduleHold(snapshot: KnownSnapshot, id: ModuleId): ModuleHold | null {
  return (statusOf(snapshot, id) as HeldModuleStatus | undefined)?.held ?? null;
}

/**
 * What a surface declares. Absent `needs` = shown on every profile. A list means ANY of them (a page shared by two
 * modules shows while either belongs).
 */
export interface ModuleNeed {
  needs?: ModuleId | readonly ModuleId[];
}

/** The one decision every gated surface makes. */
export function surfaceShown(snapshot: KnownSnapshot, surface: ModuleNeed): boolean {
  if (surface.needs === undefined) return true;
  const needs: readonly ModuleId[] = typeof surface.needs === 'string' ? [surface.needs] : surface.needs;
  return needs.some((id) => moduleWanted(snapshot, id));
}

/** A list of surfaces (nav items, tabs, panels) down to the ones this install shows, order kept. */
export function shownSurfaces<T extends ModuleNeed>(surfaces: readonly T[], snapshot: KnownSnapshot): T[] {
  return surfaces.filter((surface) => surfaceShown(snapshot, surface));
}

// ---------------------------------------------------------------------------------------------------------------------
// THE THREE FACTS' RULES. Pure, and the one place they live: the daemon's registry and
// every surface read these, never their own copy.
// ---------------------------------------------------------------------------------------------------------------------

/** The modules that belong to a streamer: run only while streaming, shown once the streamer is set up. */
export const STREAMER_MODULE_IDS: readonly ModuleId[] = Object.freeze([
  MODULE_IDS.streamerBot,
  MODULE_IDS.chatWatcher,
  MODULE_IDS.alerts,
  MODULE_IDS.obsOverlay,
  MODULE_IDS.choreographer,
]);

/** Streaming for real: `streamingNow` counts only when the streamer is set up (a hand-edited file cannot skip it). */
export function isStreaming(facts: Pick<StreamFacts, 'streamerSetUp' | 'streamingNow'>): boolean {
  return facts.streamerSetUp && facts.streamingNow;
}

/** Where the companion is drawn: exactly one place, never two. Streaming in the OBS scene = the OBS overlay; anything
 *  else (not streaming, or streaming drawn on the desktop) = the desktop presenter. */
export function companionDrawnAt(facts: StreamFacts): typeof MODULE_IDS.obsOverlay | typeof MODULE_IDS.desktopPresenter {
  return isStreaming(facts) && facts.streamDrawIn === 'obs-scene' ? MODULE_IDS.obsOverlay : MODULE_IDS.desktopPresenter;
}

/** Whether a module runs under these facts. Streamer.bot, the chat watcher, alerts and the choreographer run while
 *  streaming; the OBS overlay and the desktop presenter follow `companionDrawnAt`; the companion's brain always runs. */
export function moduleRunsFor(facts: StreamFacts, id: ModuleId): boolean {
  if (id === MODULE_IDS.obsOverlay || id === MODULE_IDS.desktopPresenter) return companionDrawnAt(facts) === id;
  if (STREAMER_MODULE_IDS.includes(id)) return isStreaming(facts);
  return true;
}

/** Every module that runs under these facts, in the catalog's order. */
export function modulesFor(facts: StreamFacts): ModuleId[] {
  return (Object.values(MODULE_IDS) as ModuleId[]).filter((id) => moduleRunsFor(facts, id));
}

/** Whether a module BELONGS under these facts (the question a surface asks): a streamer module once the streamer is
 *  set up, whether or not it runs; every other module always. */
export function moduleBelongs(facts: Pick<StreamFacts, 'streamerSetUp'>, id: ModuleId): boolean {
  return STREAMER_MODULE_IDS.includes(id) ? facts.streamerSetUp : true;
}
