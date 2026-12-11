import { logger } from '../core/logger.js';
import { NAKAMA_PROFILES, type NakamaProfile } from './profile.js';
import type { ModuleState } from '@nakama/contracts/settings';
import { isModuleId, moduleRunsFor, type HeldModuleStatus, type ModuleHold } from '@nakama/contracts/modules';
import type { StreamFacts } from '@nakama/contracts/settings';
export type { HeldModuleStatus } from '@nakama/contracts/modules';

const log = logger.child({ mod: 'modules' });

/** How a module comes up and goes down. Omitted = a gate: consumers read `isActive(id)`. */
export interface ModuleRuntime {
  start(): void | Promise<void>;
  stop(): void | Promise<void>;
}

/** One registry entry. A new module is one of these, registered once. */
export interface ProfileModule {
  id: string;
  label: string;
  /** The profiles this module runs in. A module in every profile also runs before one is chosen. */
  profiles: readonly NakamaProfile[];
  runtime?: ModuleRuntime;
  /** Declared, with no code behind it yet: the gate already knows the name. */
  pending?: boolean;
}

/** Why a module that belongs to the profile must not run now (null = it may). The rule is the caller's
 *  (`profileModules.ts` `moduleHolds`); the registry only obeys it. */
export type HoldRule = (id: string) => ModuleHold | null;

const NO_HOLDS: HoldRule = () => null;

interface ProfileApplyResult {
  profile: NakamaProfile | null;
  started: string[];
  stopped: string[];
  failed: { id: string; error: string }[];
}

/**
 * The module set behind the profile. `apply(profile, held)` stops the modules that leave or are held
 * (reverse registration order) and starts the ones that arrive (registration order); shared modules keep
 * running. Only one profile's set is ever wanted, so a streamer-only and a desktop-only module never run
 * together. Applies are serialized so two quick switches never interleave.
 */
export class ModuleRegistry {
  private readonly modules: ProfileModule[] = [];
  private readonly states = new Map<string, ModuleState>();
  /** The holds of the latest apply, on modules that belong to its profile. */
  private readonly holds = new Map<string, ModuleHold>();
  private chain: Promise<unknown> = Promise.resolve();

  register(module: ProfileModule): void {
    if (this.states.has(module.id)) throw new Error(`module ${module.id} is already registered`);
    if (module.profiles.length === 0) throw new Error(`module ${module.id} must belong to at least one profile`);
    this.modules.push(module);
    this.states.set(module.id, 'stopped');
  }

  isActive(id: string): boolean {
    return this.states.get(id) === 'running';
  }

  status(): HeldModuleStatus[] {
    return this.modules.map((m) => {
      const held = this.holds.get(m.id);
      return {
        id: m.id,
        label: m.label,
        profiles: [...m.profiles],
        state: this.states.get(m.id) ?? 'stopped',
        pending: m.pending === true,
        ...(held ? { held } : {}),
      };
    });
  }

  apply(profile: NakamaProfile | null, held: HoldRule = NO_HOLDS): Promise<ProfileApplyResult> {
    return this.serialize(() => this.reconcile(profile, (m) => belongsTo(m, profile), held));
  }

  /**
   * The module set the three facts ask for: the contract's own rule, `moduleRunsFor`, decides each module, so
   * a streamer module runs only while streaming and the companion is drawn in exactly one place. `profile` is only the
   * label the result carries. A module outside the contract's ids never runs from the facts.
   */
  applyFacts(facts: StreamFacts, profile: NakamaProfile | null, held: HoldRule = NO_HOLDS, also: readonly string[] = []): Promise<ProfileApplyResult> {
    // `also`: modules run beside the facts' own set (the streamer setup's test session runs Streamer.bot alone).
    return this.serialize(() => this.reconcile(profile, (m) => isModuleId(m.id) && (moduleRunsFor(facts, m.id) || also.includes(m.id)), held));
  }

  stopAll(): Promise<ProfileApplyResult> {
    return this.serialize(() => this.reconcile(null, () => false, NO_HOLDS));
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.chain.then(operation);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async reconcile(
    profile: NakamaProfile | null,
    belongs: (m: ProfileModule) => boolean,
    held: HoldRule,
  ): Promise<ProfileApplyResult> {
    this.holds.clear();
    for (const m of this.modules) {
      const hold = belongs(m) ? held(m.id) : null;
      if (hold) this.holds.set(m.id, hold);
    }
    const wanted = (m: ProfileModule) => belongs(m) && !this.holds.has(m.id);
    const result: ProfileApplyResult = { profile, started: [], stopped: [], failed: [] };
    for (const m of [...this.modules].reverse()) {
      if (wanted(m) || this.states.get(m.id) === 'stopped') continue;
      try {
        await m.runtime?.stop();
      } catch (err) {
        log.warn({ module: m.id, err: String(err) }, 'module stop threw; marking it stopped');
      }
      this.states.set(m.id, 'stopped');
      result.stopped.push(m.id);
    }
    for (const m of this.modules) {
      if (!wanted(m) || this.states.get(m.id) === 'running') continue;
      try {
        await m.runtime?.start();
        this.states.set(m.id, 'running');
        result.started.push(m.id);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.states.set(m.id, 'failed');
        result.failed.push({ id: m.id, error });
        log.error({ module: m.id, err: error }, 'module failed to start');
      }
    }
    log.info({ ...result, held: Object.fromEntries(this.holds) }, 'module set applied');
    return result;
  }
}

/** No profile chosen yet: only the modules every profile shares. */
function belongsTo(module: ProfileModule, profile: NakamaProfile | null): boolean {
  if (profile === null) return NAKAMA_PROFILES.every((p) => module.profiles.includes(p));
  return module.profiles.includes(profile);
}
