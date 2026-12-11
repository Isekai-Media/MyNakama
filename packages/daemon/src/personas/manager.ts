import type { CliSession } from '../cli/canaryTypes.js';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { logger } from '../core/logger.js';
import type { EventBus } from '../core/eventBus.js';
import { PersonaModule, type ClaudeRecordFactory } from './module.js';
import { mergePersona, type PersonaStore } from './store.js';
import type { PersonaConfig, PersonaUpdatePayload } from './types.js';
import { companionLaunch, describeBrain, effectiveBrain, type CompanionCliChoice } from '../cli/companion.js';
import { withLockdownInstructions } from '../cli/providers/registry.js';
import { restartRequired } from './claudeMd.js';
import { activePersona } from './activePersona.js';
import type { HelloMessage } from '@nakama/contracts/events';

interface PersonaManagerDeps {
  stopProcessTree?: (pid: number) => void;
  store: PersonaStore;
  bus: EventBus;
  /** Root of `<dataDir>/personas/` — used to derive default cwd when persona.cli.cwd is null. */
  personasDir: string;
  /** Root of `<dataDir>/sessions/` — PTY transcripts land here. */
  sessionsDir: string;
  /** Chat-safety: is chat-CLI safe mode on? Passed to each module so the tool-lockdown is
   *  (re)written before spawn (s-chat-guardrails). */
  safeMode?: () => boolean;
  captureCliSession?: (command: string) => Promise<CliSession>;
  /** The companion CLI chosen in Settings, read fresh at each launch so a switch takes on the
   *  next persona session. Absent or undefined = the persona's own CLI. */
  companionCli?: () => CompanionCliChoice | undefined;
  /** Why this persona's companion cannot start (plain words), or null. Absent = never refused. */
  companionGate?: (persona: PersonaConfig, fresh?: boolean) => Promise<string | null>;
  validateBrain?: (brain: NonNullable<PersonaConfig['brain']>) => Promise<unknown>;
  /** Test seam, handed to each module: where a locked Claude terminal role's guard reads the record from (PersonaModuleDeps.claudeRecord). */
  claudeRecord?: ClaudeRecordFactory;
  /** The reply hold of this persona's CLI; `command` names the CLI when no session is live. */
  brainStatus?: (id: string, command?: string) => { held: boolean; detail: string; result?: string };
  checkBrain?: (id: string) => Promise<unknown>;
  /** The session transcript (personas/sessionTranscript): the persona's own CLI's decoded replies, as its chat helper's. */
  transcript?: { reply(personaId: string, role: string, text: string): void };
}

export interface BrainReplacement {
  restart(persona: PersonaConfig): Promise<void>;
  release(): void;
}

export interface RelaunchResult {
  id: string;
  ok: boolean;
  /** Why it did not start, in plain words. */
  message?: string;
}

export class PersonaManager {
  private modules = new Map<string, PersonaModule>();
  private operations = new Map<string, Promise<unknown>>();
  private brainParticipant?: (id: string) => Promise<BrainReplacement>;

  constructor(private deps: PersonaManagerDeps) {
    if (deps.validateBrain) deps.store.setBrainValidator?.(deps.validateBrain);
  }

  setBrainParticipant(participant: (id: string) => Promise<BrainReplacement>): void { this.brainParticipant = participant; }

  private serialized<T>(id: string, work: () => Promise<T>): Promise<T> {
    const next = (this.operations.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
    this.operations.set(id, next);
    void next.finally(() => { if (this.operations.get(id) === next) this.operations.delete(id); }).catch(() => {});
    return next;
  }

  /** Save is the lifecycle boundary: no old role may answer after the replacement. */
  save(id: string, patch: PersonaUpdatePayload): Promise<{ updated: PersonaConfig; needsRestart: boolean; brainRestarted: boolean; warning?: string; held?: boolean; detail?: string }> {
    return this.serialized(id, async () => {
      const before = await this.deps.store.read(id);
      const next = mergePersona(before, patch, id);
      const changed = JSON.stringify(effectiveBrain(before, this.deps.companionCli?.())) !==
        JSON.stringify(effectiveBrain(next, this.deps.companionCli?.()));
      const mod = this.modules.get(id);
      const live = !!mod && (mod.state === 'running' || mod.state === 'spawning');
      if (!changed) {
        // Off is acknowledged only after main and owned roles exit, even for a live-only persona.
        if (patch.enabled === false) await this.stopNow(id);
        const updated = await this.deps.store.update(id, patch);
        if (patch.enabled === true) await this.applyConfigChangeNow(updated);
        else mod?.updateConfig(this.launchConfig(updated));
        return { updated, needsRestart: live && restartRequired(before, updated), brainRestarted: false, ...this.brainHold(id, updated) };
      }
      if (next.brain !== undefined) await this.validatePersonaBrain(next);
      const launched = this.launchConfig(next);
      await this.assertCompanionUsable(launched);
      let roles: BrainReplacement | undefined;
      let persisted = false;
      let main = mod;
      try {
        roles = await this.brainParticipant?.(id);
        if (mod) await mod.stopAndWait();
        const updated = await this.deps.store.update(id, patch);
        persisted = true;
        if (mod) mod.updateConfig(this.launchConfig(updated));
        // A manually started persona is live even with startup disabled; an explicit Off still wins.
        const start = (live || (updated.enabled && !before.enabled)) && !(before.enabled && !updated.enabled);
        if (start) {
          main = this.moduleFor(this.launchConfig(updated));
          await main.start();
          if (main.state !== 'running') throw Error(main.detail || 'The new brain could not start.');
        }
        // No role is created by this participant; it replaces only its captured active roles.
        let warning: string | undefined;
        if (start || updated.enabled) {
          try { await roles?.restart(this.launchConfig(updated)); }
          catch (error) { warning = `saved; ${error instanceof Error ? error.message : String(error)}`; }
        }
        const status = this.brainHold(id, updated);
        if (start && status?.held) {
          void this.deps.checkBrain?.(id).catch(error => logger.warn({ personaId: id, error: String(error) }, 'self-check after persona brain change did not run'));
        }
        logger.info({ personaId: id, brain: updated.brain, outcome: 'replaced' }, 'persona brain changed');
        return { updated, needsRestart: false, brainRestarted: start, warning, ...this.brainHold(id, updated) };
      } catch (error) {
        let recovery = 'could not restart either';
        try {
          const restored = persisted ? await this.deps.store.update(id, { brain: before.brain, cli: before.cli, enabled: before.enabled }) : before;
          // Reap a partially started replacement (or retry a slow old exit) before restoring.
          await main?.stopAndWait();
          main?.updateConfig(this.launchConfig(restored));
          if (live && main) {
            await main.start();
            if (main.state !== 'running') throw Error(main.detail || 'Old brain did not start.');
            recovery = 'kept your old brain, running';
          } else recovery = 'kept your old brain, stopped';
          await roles?.restart(this.launchConfig(restored));
        } catch (restoreError) {
          recovery += `; recovery: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}`;
        }
        logger.warn({ personaId: id, outcome: 'failed', recovery, error: String(error) }, 'persona brain changed');
        throw Object.assign(new Error(`Brain change failed: ${error instanceof Error ? error.message : String(error)}; ${recovery}.`), { statusCode: 409, code: 'brain_change_failed' });
      } finally { roles?.release(); }
    });
  }

  async validatePersonaBrain(persona: PersonaConfig): Promise<void> {
    if (persona.brain === undefined) return;
    try { await this.deps.validateBrain?.(persona.brain); }
    catch (error) { throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { statusCode: 400 }); }
  }

  async runtimeBrain(id: string) {
    const mod = this.modules.get(id);
    if (mod?.runtimeBrain) return { ...mod.runtimeBrain, ...this.deps.brainStatus?.(id, mod.runtimeBrain.command) };
    const persona = mod?.persona ?? this.launchConfig(await this.deps.store.read(id));
    return { ...describeBrain(persona.cli), ...this.deps.brainStatus?.(id, persona.cli.command) };
  }

  /** The hold of the CLI this saved persona launches, whether or not it is running. */
  private brainHold(id: string, saved: PersonaConfig) {
    return this.deps.brainStatus?.(id, this.launchConfig(saved).cli.command);
  }

  /** What the check runs on: the live session's CLI while the persona is On, else the CLI its
   *  saved configuration launches. Never starts, enables, saves or replaces a persona. */
  async checkTarget(id: string): Promise<{ command: string; args: string[] }> {
    const mod = this.get(id);
    const live = !!mod && (mod.state === 'running' || mod.state === 'spawning');
    const { cli } = live ? mod.persona : this.launchConfig(await this.deps.store.read(id));
    return { command: cli.command, args: [...cli.args] };
  }

  /** Every daemon session starts Off; an old saved On flag is never startup permission. */
  async syncOnStartup(): Promise<void> {
    for (const persona of await this.deps.store.list()) {
      if (persona.enabled) await this.deps.store.update(persona.id, { enabled: false });
    }
  }

  /** Stop all personas. Called on shutdown. */
  stopAll(): void {
    for (const m of this.modules.values()) m.stop();
  }

  get(id: string): PersonaModule | null {
    return this.modules.get(id) ?? null;
  }

  list(): PersonaModule[] {
    return [...this.modules.values()];
  }

  /** Role CLIs may only belong to a currently On main session, never a retained stopped module. */
  activeForRoles(): PersonaConfig | undefined {
    return activePersona(this.list().filter(m => m.state === 'running' || m.state === 'spawning'));
  }

  runningCount(): number {
    return this.list().filter((m) => m.state === 'running' || m.state === 'spawning').length;
  }

  async spawn(id: string): Promise<PersonaModule> {
    return this.serialized(id, () => this.spawnNow(id));
  }

  private async spawnNow(id: string): Promise<PersonaModule> {
    const persona = this.launchConfig(await this.deps.store.read(id));
    const existing = this.modules.get(id);
    if (existing && (existing.state === 'running' || existing.state === 'spawning')) {
      existing.updateConfig(persona);
      return existing;
    }
    await this.assertCompanionUsable(persona);
    const mod = this.moduleFor(persona);
    await mod.start();
    // A CLI that has never answered a check gets one now, so nobody has to hunt for the button.
    const status = this.deps.brainStatus?.(id, persona.cli.command);
    if (mod.state === 'running' && status?.held && status.result === 'untested') {
      void this.deps.checkBrain?.(id).catch(error => logger.warn({ personaId: id, error: String(error) }, 'CLI check after a persona start did not run'));
    }
    return mod;
  }

  stop(id: string): void {
    const mod = this.modules.get(id);
    if (!mod) return;
    mod.stop();
  }

  /** Shared by manual Off and the exclusive-persona swap; leaves persistence to the caller. */
  stopAndWait(id: string): Promise<void> {
    return this.serialized(id, () => this.stopNow(id));
  }

  private async stopNow(id: string): Promise<void> {
    const mod = this.modules.get(id);
    const roles = await this.brainParticipant?.(id);
    try {
      await mod?.stopAndWait();
    } catch (error) {
      // The request failed: retain the saved On choice and restore roles where possible.
      if (mod) await roles?.restart(mod.persona).catch(restoreError =>
        logger.warn({ personaId: id, error: String(restoreError) }, 'role recovery after failed stop'));
      throw Object.assign(new Error(`Persona did not stop: ${error instanceof Error ? error.message : String(error)}`), { statusCode: 409, code: 'persona_stop_failed' });
    } finally { roles?.release(); }
  }

  /** A refused restart leaves a running persona exactly as it was. */
  async restart(id: string): Promise<PersonaModule> {
    return this.serialized(id, () => this.restartNow(id));
  }

  private async restartNow(id: string): Promise<PersonaModule> {
    const persona = this.launchConfig(await this.deps.store.read(id));
    await this.assertCompanionUsable(persona);
    const existing = this.modules.get(id);
    const mod = this.moduleFor(persona);
    if (!existing) {
      await mod.start();
      return mod;
    }
    await mod.restart();
    return mod;
  }

  /** The companion: the avatar's persona, else the first (the panel's companionPersona rule). */
  async companionId(): Promise<string | undefined> {
    const personas = await this.deps.store.list();
    return (personas.find((p) => p.avatar?.enabled) ?? personas[0])?.id;
  }

  /**
   * A new brain for the persona that should be running (a Settings brain switch): a live one
   * restarts on it, an enabled one that is stopped (the old brain refused it) starts. `wake` only
   * prefers a persona that is already On; it never enables one (a
   * fresh install starts no seeded persona, and nothing starts a CLI behind the first run; the
   * persona the user makes is turned on at Meet). Legacy duplicate choices are saved off first. A
   * refusal is reported without switching identity.
   */
  async relaunchEnabled(wake?: string): Promise<RelaunchResult[]> {
    const results: RelaunchResult[] = [];
    if (wake) await this.deps.store.read(wake); // an unknown wake still fails before anything changes
    const selected = await this.normalizeOn(wake);
    if (selected) {
      const p = selected;
      const mod = this.modules.get(p.id);
      const live = !!mod && (mod.state === 'running' || mod.state === 'spawning');
      try {
        await (live ? this.restart(p.id) : this.spawn(p.id));
        results.push({ id: p.id, ok: true });
      } catch (err) {
        results.push({ id: p.id, ok: false, message: err instanceof Error ? err.message : String(err) });
      }
    }
    return results;
  }

  /** On means enabled OR live. Keep an explicit wake, else the runtime selector's winner.
   * Persist every other on choice off and await real exits before the caller starts/restarts.
   * With the saved choices repaired, future starts do no extra writes or logging. */
  private async normalizeOn(wake?: string): Promise<PersonaConfig | undefined> {
    const candidates = (await this.deps.store.list())
      .map((persona) => ({ persona, state: this.modules.get(persona.id)?.state ?? 'stopped' }))
      .filter(({ persona, state }) => persona.enabled || state === 'running' || state === 'spawning');
    const selected = (wake ? candidates.find((m) => m.persona.id === wake)?.persona : undefined)
      ?? activePersona(candidates);
    if (!selected) return undefined;
    const off = candidates.filter((m) => m.persona.id !== selected.id);
    const touched: typeof off = [];
    try {
      for (const row of off) {
        touched.push(row);
        const { persona } = row;
        const mod = this.modules.get(persona.id);
        await mod?.stopAndWait();
        const edited = persona.enabled ? await this.deps.store.update(persona.id, { enabled: false }) : persona;
        mod?.updateConfig(this.launchConfig(edited));
      }
    } catch (error) {
      for (const { persona, state } of touched) {
        try {
          await this.deps.store.update(persona.id, { enabled: persona.enabled });
          const mod = this.modules.get(persona.id);
          if (mod && (state === 'running' || state === 'spawning')) {
            await mod.stopAndWait(); mod.updateConfig(this.launchConfig(persona)); await mod.start();
          }
        } catch (restoreError) { logger.warn({ personaId: persona.id, error: String(restoreError) }, 'normalization recovery failed'); }
      }
      throw error;
    }
    if (off.length > 0) {
      logger.info({ on: selected.id, off: off.map((m) => m.persona.id) }, 'one persona on: normalized saved/runtime choices');
    }
    return selected;
  }

  /** The persona's module, created on first use; an existing one takes the new launch config. */
  private moduleFor(persona: PersonaConfig): PersonaModule {
    const existing = this.modules.get(persona.id);
    if (existing) {
      existing.updateConfig(persona);
      return existing;
    }
    const mod = new PersonaModule({
      stopProcessTree: this.deps.stopProcessTree,
      persona,
      cwd: this.resolveCwd(persona),
      bus: this.deps.bus,
      sessionsDir: this.deps.sessionsDir,
      safeMode: this.deps.safeMode,
      captureCliSession: this.deps.captureCliSession,
      validateBrain: p => this.validatePersonaBrain(p),
      claudeRecord: this.deps.claudeRecord,
      ...(this.deps.transcript ? { transcriptReply: (text: string) => this.deps.transcript!.reply(persona.id, 'chat', text) } : {}),
    });
    this.modules.set(persona.id, mod);
    return mod;
  }

  /** No companion starts without a usable CLI choice; the refusal says why in plain words. */
  private async assertCompanionUsable(persona: PersonaConfig): Promise<void> {
    await this.validatePersonaBrain(persona);
    const refusal = await this.deps.companionGate?.(persona);
    if (refusal) throw Object.assign(new Error(refusal), { statusCode: 409, code: 'companion_refused' });
  }

  /**
   * Called by routes after a persona is mutated. If enabled flipped on, spawn;
   * if it flipped off, stop. Otherwise refresh config in any existing module.
   */
  async applyConfigChange(edited: PersonaConfig): Promise<void> {
    return this.serialized(edited.id, () => this.applyConfigChangeNow(edited));
  }

  private async applyConfigChangeNow(edited: PersonaConfig): Promise<void> {
    const persona = this.launchConfig(edited);
    const mod = this.modules.get(persona.id);
    if (persona.enabled) {
      if (!mod || (mod.state !== 'running' && mod.state !== 'spawning')) {
        await this.spawnNow(persona.id);
      } else {
        mod.updateConfig(persona);
      }
    } else if (mod) {
      await this.stopNow(persona.id);
      mod.updateConfig(persona);
    }
  }

  /**
   * Drop a module entirely (pre-delete). Awaits the process exit so the
   * caller can safely remove the persona directory — on Windows the dir is
   * the CLI's cwd and can't be removed while the process is alive.
   */
  async forget(id: string): Promise<void> {
    return this.serialized(id, async () => {
      const mod = this.modules.get(id);
      const live = mod?.state === 'running' || mod?.state === 'spawning';
      try { await mod?.stopAndWait(); }
      catch (error) {
        if (live && mod) {
          try { await mod.stopAndWait(); await mod.start(); }
          catch (restoreError) { logger.warn({ personaId: id, error: String(restoreError) }, 'delete recovery failed'); }
        }
        throw error;
      }
      this.modules.delete(id);
    });
  }

  /** The persona as its session launches it: the companion CLI choice applied to its CLI, and
   *  under the lockdown its instruction file handed over by flag (the Read deny stops Claude
   *  Code 2.1.300 auto-loading CLAUDE.md). Pool role CLIs inherit this launch. */
  private launchConfig(persona: PersonaConfig): PersonaConfig {
    const chosen = companionLaunch(persona.cli, effectiveBrain(persona, this.deps.companionCli?.()));
    const cli = (this.deps.safeMode?.() ?? true) ? this.withInstructions({ ...persona, cli: chosen }) : chosen;
    return cli === persona.cli ? persona : { ...persona, cli };
  }

  /** Locked-down launch: the persona's own instruction file by flag (a missing file adds
   *  nothing, since the CLI would refuse to start), and no persona-supplied prompt flags. */
  private withInstructions(persona: PersonaConfig): PersonaConfig['cli'] {
    const file = resolve(this.resolveCwd(persona), persona.claudeMdPath);
    const present = existsSync(file);
    const args = withLockdownInstructions(persona.cli.command, persona.cli.args, present ? file : null, true);
    if (!present) {
      logger.warn({ personaId: persona.id, file }, 'persona instruction file missing; the locked-down CLI starts without it');
    }
    return { ...persona.cli, args };
  }

  private resolveCwd(persona: PersonaConfig): string {
    if (persona.cli.cwd) return persona.cli.cwd;
    return join(this.deps.personasDir, persona.id);
  }

  /** Snapshot the runtime state of every known module — for /ws hello messages. */
  snapshot(): HelloMessage['personas'] {
    return this.list().map((m) => ({
      personaId: m.id,
      state: m.state,
      detail: m.detail,
      pid: m.pid,
    }));
  }

  /** Counts derived from runtime modules — manager is the source of truth. */
  counts(): { running: number } {
    return { running: this.runningCount() };
  }

  /** Install a debug log of every state change. Called once at startup. */
  installDebugLogging(): void {
    this.deps.bus.subscribe((event) => {
      if (event.type !== 'persona.state') return;
      logger.debug({ event }, 'persona state changed');
    });
  }
}
