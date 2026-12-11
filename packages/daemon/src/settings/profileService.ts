import type { EventBus } from '../core/eventBus.js';
import type { ModuleRegistry } from './moduleRegistry.js';
import { MODULE_IDS, moduleHolds } from './profileModules.js';
import { firstRunOwed, readStreamFacts } from './facts.js';
import {
  NAKAMA_PROFILES,
  PROFILE_AVAILABILITY,
  invalidProfileError,
  isNakamaProfile,
  profileNotOfferedError,
  type NakamaProfile,
} from './profile.js';
import type { SettingsStore } from './store.js';
import { isStreaming, type ProfileSnapshotV2 } from '@nakama/contracts/modules';
import type { StreamFacts } from '@nakama/contracts/settings';
import type { NakamaSettings } from './types.js';
export type { ProfileSnapshotV2 } from '@nakama/contracts/modules';

export interface ProfileServiceDeps {
  settings: SettingsStore;
  modules: ModuleRegistry;
  bus: EventBus;
  /** Which profiles this build offers; omitted = `PROFILE_AVAILABILITY`. */
  offered?: Readonly<Record<NakamaProfile, boolean>>;
}

/**
 * Which input drives the module set. While the first run is owed, the first run's own answer (`profile`)
 * does, as before the facts: a fresh install that has not answered runs only the shared modules, and one that answered
 * streamer can set up Streamer.bot and OBS inside the first run. Once no first run is owed, the three facts do,
 * through the contract's one rule (`moduleRunsFor`). The rules themselves live only in `@nakama/contracts/modules`.
 */
type ModuleSetInput = { by: 'profile'; profile: NakamaProfile | null } | { by: 'facts'; facts: StreamFacts };

/** What the streamer setup's test session runs beside the user's own set: the Streamer.bot connection, for the test
 *  alone. Chat is not read by the companion, alerts stay off, and the companion is not moved to OBS. (The OBS check
 *  makes its own one-off read, stream/obs/obsSetup.ts.) */
const TRIAL_MODULES: readonly string[] = [MODULE_IDS.streamerBot];

export function moduleSetInput(settings: NakamaSettings): ModuleSetInput {
  const profile = settings.profile ?? null;
  if (profile === null || firstRunOwed(settings)) return { by: 'profile', profile };
  return { by: 'facts', facts: readStreamFacts(settings) };
}

/** Whether the streamer's connections (Streamer.bot, OBS, the chat helper) are wanted now, by the same input. */
export function streamerConnectionsWanted(settings: NakamaSettings): boolean {
  const input = moduleSetInput(settings);
  return input.by === 'facts' ? isStreaming(input.facts) : input.profile === 'streamer';
}

/**
 * The profile switch and the three facts: persist the choice, then reconcile the module set at once, without a
 * restart. Personas, memory and every other setting stay as they are. Every apply carries the holds read from the
 * settings at that moment (`moduleHolds`), so the companion stays off the desktop until its first run is done.
 */
export class ProfileService {
  /** Whether the streamer's connections were wanted at the last apply (null before the first). */
  private appliedStreaming: boolean | null = null;

  constructor(private readonly deps: ProfileServiceDeps) {
    // The streamer setup's test session opens and closes Streamer.bot at once (A2's Q3).
    deps.settings.setupTrial?.onChange(() => this.refresh());
  }

  /** Start the saved set's modules (daemon start). */
  async boot(): Promise<void> {
    await this.applyCurrent();
  }

  /** Re-apply with the holds as they are now (the first run just completed). Finishing the first run ends streaming
   *  (A1's amendment 2), so when that changes whether the streamer's connections are wanted, every listener is told
   *  (the OBS scene reader closes on `profile.changed`); otherwise nothing is announced, as before. */
  async refresh(): Promise<void> {
    if (await this.applyCurrent()) this.announce();
  }

  current(): NakamaProfile | null {
    return this.deps.settings.get().profile ?? null;
  }

  /** The three facts as stored and migrated (A1's `readStreamFacts`). */
  facts(): StreamFacts {
    return readStreamFacts(this.deps.settings.get());
  }

  /** Whether Streamer.bot, OBS and the chat helper are wanted now (the same input as the module set). */
  streaming(): boolean {
    return streamerConnectionsWanted(this.deps.settings.get());
  }

  offered(profile: NakamaProfile): boolean {
    return (this.deps.offered ?? PROFILE_AVAILABILITY)[profile] === true;
  }

  async switchTo(profile: NakamaProfile): Promise<ProfileSnapshotV2> {
    if (!isNakamaProfile(profile)) throw invalidProfileError(profile);
    if (profile !== this.current()) {
      if (!this.offered(profile)) throw profileNotOfferedError(profile);
      await this.deps.settings.chooseProfile(profile);
    }
    await this.applyCurrent();
    this.announce(profile);
    return this.snapshot();
  }

  /**
   * Change the facts (the settings API): validated and written by the store (`setStreamFacts`: 400 for a bad patch,
   * 409 `streamer_not_set_up` for streaming without the setup), then the module set is reconciled at once.
   */
  async setFacts(raw: unknown): Promise<ProfileSnapshotV2> {
    await this.deps.settings.setStreamFacts(raw);
    await this.applyCurrent();
    this.announce();
    return this.snapshot();
  }

  snapshot(): ProfileSnapshotV2 {
    return {
      profile: this.current(),
      profiles: NAKAMA_PROFILES,
      modules: this.deps.modules.status(),
      choices: NAKAMA_PROFILES.map((id) => ({ id, available: this.offered(id) })),
      facts: this.facts(),
    };
  }

  /** `profile.changed` carries a chosen profile and the three facts as held now, so a listener follows a facts flip
   *  without a re-read; a fresh install that has not answered has nothing to announce. */
  private announce(fallback?: NakamaProfile): void {
    const profile = this.current() ?? fallback;
    if (profile) this.deps.bus.publish({ type: 'profile.changed', profile, facts: this.facts() });
  }

  /** Reconcile the module set with the settings as they are now; true when whether the streamer's connections are
   *  wanted changed since the last apply. */
  private async applyCurrent(): Promise<boolean> {
    const settings = this.deps.settings.get();
    const streaming = streamerConnectionsWanted(settings);
    const changed = this.appliedStreaming !== null && this.appliedStreaming !== streaming;
    this.appliedStreaming = streaming;
    const holds = moduleHolds(settings);
    const input = moduleSetInput(settings);
    if (input.by === 'profile') await this.deps.modules.apply(input.profile, holds);
    else await this.deps.modules.applyFacts(input.facts, settings.profile ?? null, holds, this.deps.settings.setupTrial?.isOpen() ? TRIAL_MODULES : []);
    return changed;
  }
}
