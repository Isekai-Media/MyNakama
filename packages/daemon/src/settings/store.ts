import { SetupTrial } from './setupTrial.js';
import { freshStreamerSetup, normalizeStreamerSetup, type StreamerSetupRecord } from './streamerSetup.js';
import { isVoiceOutput, normalizeVoiceOutput, type VoiceOutput } from '../voice/controlOutput.js';
import { isVoiceMode, normalizeVoiceMode, type VoiceMode } from '../voice/controlState.js';
import { parseObsSceneEnergies, parseObsScenes, type ObsSceneEnergies, type ObsSceneMapping } from './obsScenes.js';
import { join } from 'node:path';
import { atomicWriteFile } from '../core/atomicWrite.js';
import { logger } from '../core/logger.js';
import type { NakamaSettings, KnowledgeSetting, MemorySetting } from './types.js';
import type { CompanionCliChoice } from '../cli/companion.js';
import { normalizeChatOverlay } from './chatOverlay.js';
import { normalizeChatWindow } from './chatWindow.js';
import { passwordAction, patchStreamerBot } from './publicSettings.js';
import { SbPassword } from './sbPassword.js';
import { invalidProfileError, isNakamaProfile, type NakamaProfile } from './profile.js';
import { firstRunOwed, normalizeFacts, patchStreamFacts, readDefaultPersona, readStreamFacts, readStreamFactsPatch, readUserName } from './facts.js';
import { profileOfFacts, readDataCliTimers, type StreamFacts } from '@nakama/contracts/settings';
import { lockHelperSafeMode, withoutRetiredKeys } from './helperLock.js';
import { readSecurityLayerConfig, type SecurityLayerConfig } from '../security/layer/contract.js';
import { defaultCompanionPrefs, normalizeCompanionPrefs, patchCompanionPrefs } from './companionPrefs.js';
import { AGENT_UPDATES } from '@nakama/contracts/plugin';
import { GENERAL_WAKE_NAMES, WAKE_LIMITS, WAKE_WORD_PATTERN, type AudioDeviceChoice, type AudioSettings, type GeneralWakeName, type SettingsPatch, type WakeSettings } from '@nakama/contracts/settings';
import { clampSilenceMs } from './silence.js';
export type { SettingsPatch } from '@nakama/contracts/settings';

/** The longest wake word or "heard as" spelling, and the longest device id or label, in characters. */
const WAKE_PHRASE_MAX_CHARS = 40;
const AUDIO_DEVICE_FIELD_MAX_CHARS = 256;
const badSetting = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The most personas one `heardAs` names (W9). */
export const WAKE_HEARD_AS_PERSONAS_MAX = 32;
/** A persona id's shape (the mic events' `PERSONA_ID`): a letter or digit first, so no `__proto__` and no free text. */
const PERSONA_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * One wake word or spelling: lowercased, spaces folded; at most `WAKE_PHRASE_MAX_CHARS`, and 1 to `wordsPerPhrase`
 * words counted the way the wake gate counts them (`WAKE_WORD_PATTERN`, W8), so a stored phrase never breaks the gate.
 */
function wakePhrase(raw: unknown, what: string): string {
  const phrase = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  const words = phrase.match(WAKE_WORD_PATTERN)?.length ?? 0;
  if (!phrase || phrase.length > WAKE_PHRASE_MAX_CHARS || words < 1 || words > WAKE_LIMITS.wordsPerPhrase) {
    throw badSetting(`each ${what} is 1 to ${WAKE_LIMITS.wordsPerPhrase} words, at most ${WAKE_PHRASE_MAX_CHARS} characters`);
  }
  return phrase;
}
/** A list of phrases, deduped in order, at most `max`. */
function wakePhrases(raw: unknown, max: number, what: string): string[] {
  if (!Array.isArray(raw)) throw badSetting(`${what} must be a list`);
  const out = [...new Set(raw.map((p) => wakePhrase(p, what)))];
  if (out.length > max) throw badSetting(`at most ${max} ${what}s`);
  return out;
}

/**
 * The wake settings a patch carries (design "Nakama wake word — design" §E), validated by `WAKE_LIMITS`:
 * a 400 for any breach, so nothing half-checked is stored. Only the keys given are kept; the result replaces the
 * stored object whole.
 */
function readWakeSettings(raw: unknown): WakeSettings {
  if (!isRecord(raw)) throw badSetting('wake must be an object');
  const out: WakeSettings = {};
  if (raw.on !== undefined) {
    if (typeof raw.on !== 'boolean') throw badSetting('wake.on must be a boolean');
    out.on = raw.on;
  }
  if (raw.words !== undefined) out.words = wakePhrases(raw.words, WAKE_LIMITS.words, 'wake word');
  if (raw.general !== undefined) {
    if (!isRecord(raw.general)) throw badSetting('wake.general must be an object');
    const general: Partial<Record<GeneralWakeName, boolean>> = {};
    for (const [name, on] of Object.entries(raw.general)) {
      if (!(GENERAL_WAKE_NAMES as readonly string[]).includes(name) || typeof on !== 'boolean') throw badSetting(`wake.general takes only ${GENERAL_WAKE_NAMES.join(', ')}, each a boolean`);
      general[name as GeneralWakeName] = on;
    }
    out.general = general;
  }
  if (raw.heardAs !== undefined) {
    if (!isRecord(raw.heardAs)) throw badSetting('wake.heardAs must be an object');
    // W9: each key a persona id, at most WAKE_HEARD_AS_PERSONAS_MAX, built from entries (never by assignment, so a
    // `__proto__` key could never set a prototype even past the shape check).
    const entries = Object.entries(raw.heardAs);
    if (entries.length > WAKE_HEARD_AS_PERSONAS_MAX) throw badSetting(`wake.heardAs names at most ${WAKE_HEARD_AS_PERSONAS_MAX} personas`);
    out.heardAs = Object.fromEntries(entries.map(([persona, spellings]) => {
      if (!PERSONA_ID.test(persona)) throw badSetting('each wake.heardAs key is a persona id');
      return [persona, wakePhrases(spellings, WAKE_LIMITS.heardAsPerPersona, 'heard-as spelling')];
    }));
  }
  return out;
}

/** One device choice, or null for the system default. */
function deviceChoice(raw: unknown): AudioDeviceChoice | null {
  if (raw === null) return null;
  const ok = (v: unknown): v is string => typeof v === 'string' && v.length <= AUDIO_DEVICE_FIELD_MAX_CHARS;
  if (!isRecord(raw) || !ok(raw.id) || !ok(raw.label)) throw badSetting(`a device is { id, label }, each a string of at most ${AUDIO_DEVICE_FIELD_MAX_CHARS} characters`);
  return { id: raw.id, label: raw.label };
}
/** The audio choices after a patch: an absent side is kept, a null side goes back to the system default (left out). */
function patchAudio(current: AudioSettings | undefined, raw: unknown): AudioSettings {
  if (!isRecord(raw)) throw badSetting('audio must be an object');
  const next: AudioSettings = { ...(current ?? {}) };
  for (const side of ['input', 'output'] as const) {
    if (raw[side] === undefined) continue;
    const choice = deviceChoice(raw[side]);
    if (choice) next[side] = choice;
    else delete next[side];
  }
  return next;
}

/** The generic patch's `conversation`, minus the once-only markers (`fillerAcksResetAt`, `silenceMigratedAt`): load.ts's alone. */
function withoutResetMarker(patch: unknown): Partial<NakamaSettings['conversation']> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return {};
  const { fillerAcksResetAt: _internal, silenceMigratedAt: _marker, ...rest } = patch as Record<string, unknown>;
  return rest as Partial<NakamaSettings['conversation']>;
}

/**
 * Holds the canonical in-memory settings and persists changes to
 * `<dataDir>/settings.json`. The instance is shared with index.ts wiring so a
 * live PATCH can both write to disk AND drive the in-process side effects
 * (SB reconnect, bot-username list, new-persona defaults).
 */
export class SettingsStore {
  private settings: NakamaSettings;
  /** The streamer setup's test session (A2's Q3): memory only, never written. */
  readonly setupTrial = new SetupTrial();
  private writes: Promise<unknown> = Promise.resolve();
  /**
   * The companion this run opens on in place of the saved pick, because the saved one's last load failed
   * (settings/companionLoad.ts). Memory only and never written: the saved pick stays the user's word on
   * disk. A pick by the user clears it.
   */
  private startCompanion: string | null = null;

  voiceOutput(): VoiceOutput { return normalizeVoiceOutput(this.settings.voiceOutput); }
  voiceMode(): VoiceMode { return normalizeVoiceMode(this.settings.voiceMode); }
  setVoiceMode(mode: VoiceMode): Promise<void> {
    return this.serialize(async () => {
      if (!isVoiceMode(mode)) throw Object.assign(new Error('Invalid voice mode'), { statusCode: 400 });
      const next = { ...this.settings, voiceMode: mode };
      await this.write(next);
      this.settings = next;
    });
  }

  /** Deliberately absent from the generic patch: only the local voice control writes it. */
  setVoiceOutput(choice: VoiceOutput): Promise<void> {
    return this.serialize(async () => {
      if (!isVoiceOutput(choice)) throw Object.assign(new Error('Invalid voice output'), { statusCode: 400 });
      const next = { ...this.settings, voiceOutput: choice };
      await this.write(next);
      this.settings = next;
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.writes.then(operation);
    this.writes = next.catch(() => undefined);
    return next;
  }

  /** Internal proof writer; deliberately absent from SettingsPatch. */
  proveCli(command: string, version: string, valid: () => boolean): Promise<void> {
    return this.serialize(async () => {
      if (!valid()) throw Error("Persona session changed before saving proof.");
      const previous = this.settings;
      const next = { ...previous, cliProofs: { ...previous.cliProofs, [command]: version } };
      await this.write(next);
      if (!valid()) {
        await this.write(previous);
        throw Error("Persona session changed while saving proof.");
      }
      this.settings = next;
    });
  }

  /** Withdraw one CLI's proof (a check on it has started, so only its pass may restore it).
   *  Deliberately absent from SettingsPatch, like the writer above. */
  revokeCliProof(command: string): Promise<void> {
    return this.serialize(async () => {
      if (this.settings.cliProofs?.[command] === undefined) return;
      const { [command]: _withdrawn, ...kept } = this.settings.cliProofs;
      const next = { ...this.settings, cliProofs: kept };
      await this.write(next);
      this.settings = next;
    });
  }

  /** The memory store's switch and its location (the record routes); deliberately absent from SettingsPatch. Only `memory` changes. */
  setMemory(patch: Partial<MemorySetting>): Promise<NakamaSettings> {
    return this.serialize(async () => {
      if ((patch.save !== undefined && typeof patch.save !== 'boolean') || (patch.private !== undefined && typeof patch.private !== 'boolean')) {
        throw Object.assign(new Error('Invalid memory setting'), { statusCode: 400 });
      }
      const before = this.settings.memory;
      const memory: MemorySetting = { save: patch.save ?? before?.save ?? true, ...((patch.private ?? before?.private) ? { private: true } : {}) };
      const next = { ...this.settings, memory };
      await this.write(next);
      this.settings = next;
      logger.info({ memory }, 'memory setting saved');
      return next;
    });
  }

  /** Internal knowledge-root writer (memory/knowledge/open.ts and the knowledge route validate first); deliberately absent from
   *  SettingsPatch, so the generic PUT can never set a root. Only `knowledge` changes. */
  setKnowledge(knowledge: KnowledgeSetting): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const next = { ...this.settings, knowledge: { root: knowledge.root, ...(knowledge.migratedAt ? { migratedAt: knowledge.migratedAt } : {}) } };
      await this.write(next);
      this.settings = next;
      logger.info({ knowledge: next.knowledge }, 'knowledge root setting saved');
      return next;
    });
  }

  /** The security layer's config, read through the contract's reader every time: a hand-edited bad value falls back
   *  for that key alone. The layer's one getter. */
  securityLayer(): SecurityLayerConfig {
    return readSecurityLayerConfig(this.settings.security);
  }

  /** Internal security-layer writer (the security route): the raw input is re-read through the reader first, so only
   *  the four channels' known keys are stored; deliberately absent from SettingsPatch. `chatCliSafeMode` is kept. */
  setSecurity(raw: unknown): Promise<SecurityLayerConfig> {
    return this.serialize(async () => {
      const layer = readSecurityLayerConfig(raw);
      const next = { ...this.settings, security: { ...this.settings.security, chat: { ...layer.chat }, command: { ...layer.command }, alert: { ...layer.alert }, mic: { ...layer.mic } } };
      await this.write(next);
      this.settings = next;
      logger.info({ securityLayer: layer }, 'security layer settings saved');
      return layer;
    });
  }

  /** Internal companion-CLI writer: the caller validates the choice against detection, and it is
   *  deliberately absent from SettingsPatch so the generic PUT can never set an unusable CLI. */
  chooseCompanionCli(choice: CompanionCliChoice): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const next = { ...this.settings, companionCli: { ...choice } };
      await this.write(next);
      this.settings = next;
      logger.info({ companionCli: choice }, 'companion CLI chosen');
      return next;
    });
  }
  /** Internal install writer: the route checks the path against the detected installs first;
   *  null returns that CLI to PATH order. Absent from SettingsPatch like the choice above. */
  chooseCliInstall(cli: CompanionCliChoice['cli'], path: string | null): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const { [cli]: _previous, ...others } = this.settings.cliInstalls ?? {};
      const next = { ...this.settings, cliInstalls: path ? { ...others, [cli]: path } : others };
      await this.write(next);
      this.settings = next;
      logger.info({ cli, path }, 'CLI install chosen');
      return next;
    });
  }
  /** Internal profile writer: ProfileService switches the module set around it, so the generic
   *  PUT never carries the profile. `profile` changes, and choosing streamer makes the streamer setup due
   *  when it was never offered (desktop C5): a desktop user who turns streamer on later gets the setup. */
  chooseProfile(profile: NakamaProfile): Promise<NakamaSettings> {
    return this.serialize(async () => {
      if (!isNakamaProfile(profile)) throw invalidProfileError(profile);
      // The three facts follow once no first run is owed (a Settings switch): streamer = set up and streaming;
      // desktop = not streaming, the setup kept. During an owed first run the answer is recorded as the profile only:
      // `streamerSetUp` is written by the first run when the Streamer.bot and OBS setup completes (amendment 2).
      const facts = readStreamFacts(this.settings);
      const next = firstRunOwed(this.settings) ? { ...this.settings, profile } : {
        ...this.settings,
        profile,
        streamerSetUp: profile === 'streamer' || facts.streamerSetUp,
        streamingNow: profile === 'streamer',
        streamDrawIn: facts.streamDrawIn,
      };
      if (profile === 'streamer' && !next.streamerSetup) next.streamerSetup = freshStreamerSetup();
      await this.write(next);
      this.settings = next;
      logger.info({ profile }, 'profile chosen');
      return next;
    });
  }
  /**
   * The three facts' one writer; absent from SettingsPatch. The patch is checked whole first
   * (`readStreamFactsPatch`, `patchStreamFacts`: streaming now only when set up), and `profile` is written through in
   * the same save, so its readers never see the facts and the profile disagree. While the first run is owed, `profile`
   * is left as it is (null stays null); finishing the first run settles it (completeOnboarding).
   */
  setStreamFacts(raw: unknown): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const patch = readStreamFactsPatch(raw);
      const facts: StreamFacts = patchStreamFacts(readStreamFacts(this.settings), patch);
      // `profile` follows the facts, except while the first run is owed: it stays as the first run left it until then.
      const next = { ...this.settings, ...facts, profile: firstRunOwed(this.settings) ? this.settings.profile ?? null : profileOfFacts(facts, false) };
      // As with chooseProfile: an install set up as a streamer now gets the streamer setup when it was never offered.
      if (facts.streamerSetUp && !next.streamerSetup) next.streamerSetup = freshStreamerSetup();
      await this.write(next);
      this.settings = next;
      logger.info({ facts, profile: next.profile }, 'stream facts saved');
      return next;
    });
  }
  /** What the companion calls the user; absent from SettingsPatch. Cleaned and capped; empty or null = none. */
  setUserName(raw: unknown): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const userName = readUserName(raw);
      const next = { ...this.settings, userName };
      await this.write(next);
      this.settings = next;
      logger.info({ userNameSet: userName !== null }, 'user name saved');
      return next;
    });
  }
  /** The default persona; absent from SettingsPatch. The caller checks the persona exists; null = the first. */
  setDefaultPersona(raw: unknown): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const defaultPersona = readDefaultPersona(raw);
      const next = { ...this.settings, defaultPersona };
      await this.write(next);
      this.settings = next;
      logger.info({ defaultPersona }, 'default persona saved');
      return next;
    });
  }
  /** The companion this run uses: the start's stand-in when the saved pick last failed to load, else the saved pick. */
  companionInUse(): string | null {
    return this.startCompanion ?? normalizeCompanionPrefs(this.settings.companion).species;
  }

  /** Sets (or clears, with null) the start's stand-in for this run. Never written; the species route calls it once. */
  startOn(id: string | null): void {
    this.startCompanion = id;
  }

  /** Internal species writer: the route checks the id against the installed packages first. */
  chooseSpecies(id: string): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const next = { ...this.settings, companion: { ...normalizeCompanionPrefs(this.settings.companion), species: id } };
      await this.write(next);
      this.settings = next;
      // The user picked: their word wins over the start's stand-in.
      this.startCompanion = null;
      logger.info({ species: id }, 'species chosen');
      return next;
    });
  }

  /** Settings → Reset: the five first-screen settings back to their defaults. Only `companion`
   *  changes; memories, personas and every other setting are kept. */
  resetCompanionPrefs(): Promise<NakamaSettings> {
    return this.serialize(async () => {
      // The five go back to their defaults; the chosen species is not one of them and stays.
      const species = normalizeCompanionPrefs(this.settings.companion).species;
      const next = { ...this.settings, companion: { ...defaultCompanionPrefs(), species } };
      await this.write(next);
      this.settings = next;
      logger.info('companion preferences reset');
      return next;
    });
  }

  /** Marks a fresh install's first run as started (an install seeded before the marker existed). */
  markOnboardingStarted(at: Date): Promise<NakamaSettings> {
    return this.serialize(async () => {
      if (this.settings.onboarding?.startedAt) return this.settings;
      const next = { ...this.settings, onboarding: { ...this.settings.onboarding, startedAt: at.toISOString() } };
      await this.write(next);
      this.settings = next;
      return next;
    });
  }

  /** Internal onboarding writer (the first run's completion); absent from SettingsPatch. */
  completeOnboarding(at: Date): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const owed = firstRunOwed(this.settings);
      const next = { ...this.settings, onboarding: { ...this.settings.onboarding, completedAt: at.toISOString() } };
      // A streamer's first finish makes the streamer setup due, once (a re-run never brings it back).
      if (next.profile === 'streamer' && !next.streamerSetup) next.streamerSetup = freshStreamerSetup();
      // Finishing an owed first run writes `streamingNow: false` whatever was answered, and `profile` follows (amendment
      // 2). A re-run from Settings by an install that owed none changes no fact.
      if (owed) {
        const facts = readStreamFacts(this.settings);
        Object.assign(next, { streamerSetUp: facts.streamerSetUp, streamingNow: false, streamDrawIn: facts.streamDrawIn });
        if (next.profile !== null) next.profile = profileOfFacts({ streamingNow: false }, false);
      }
      await this.write(next);
      this.settings = next;
      logger.info({ completedAt: next.onboarding.completedAt }, 'onboarding completed');
      return next;
    });
  }
  /** Internal onboarding writer: the Arrive card was dismissed ("Got it", or the window closed on it). */
  markArrived(at: Date): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const next = { ...this.settings, onboarding: { ...this.settings.onboarding, arrivedAt: at.toISOString() } };
      await this.write(next);
      this.settings = next;
      return next;
    });
  }
  /** Scene mapping uses the same queue as every other settings write. */
  saveObsScenes(raw: unknown): Promise<ObsSceneMapping> {
    const mapping = parseObsScenes(raw);
    return this.serialize(async () => {
      const next = { ...this.settings, obsScenes: mapping };
      await this.write(next);
      this.settings = next;
      return { ...mapping };
    });
  }

  /** The energy each scene sets: validated here, and written through the same queue as the mapping beside it. */
  saveObsSceneEnergies(raw: unknown): Promise<ObsSceneEnergies> {
    const energies = parseObsSceneEnergies(raw);
    return this.serialize(async () => {
      const next = { ...this.settings, obsSceneEnergies: energies };
      await this.write(next);
      this.settings = next;
      return { ...energies };
    });
  }

  /** OBS's WebSocket port (its route validates it first). */
  saveObsPort(port: number): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const next = { ...this.settings, obs: { port } };
      await this.write(next);
      this.settings = next;
      return next;
    });
  }
  /**
   * The streamer setup's one writer: `change` reads the LATEST record inside the settings queue and returns the next
   * one (or null to write nothing), so two quick patches never build from the same old record and erase each other
   * (review finding 5). A `change` that throws (a refused patch) writes nothing and rejects with its error.
   */
  updateStreamerSetup(change: (current: StreamerSetupRecord | null) => StreamerSetupRecord | null): Promise<NakamaSettings> {
    return this.serialize(async () => {
      const record = change(this.settings.streamerSetup ?? null);
      if (!record) return this.settings;
      const next = { ...this.settings, streamerSetup: record };
      await this.write(next);
      this.settings = next;
      return next;
    });
  }
  private readonly path: string;
  private readonly sb: SbPassword;

  /**
   * `sbPassword` is the Streamer.bot password's one home (settings/sbPassword.ts). Without one (a test, a tool), a
   * password patch is refused with 503 and nothing is ever written for it.
   */
  constructor(initial: NakamaSettings, opts: { sbPassword?: SbPassword } = {}) {
    this.sb = opts.sbPassword ?? new SbPassword(null, {});
    const { password: _plain, ...streamerBot } = initial.streamerBot as NakamaSettings['streamerBot'] & { password?: unknown };
    this.settings = { ...withoutRetiredKeys(initial), security: lockHelperSafeMode(initial.security ?? {}), streamerBot:{...streamerBot,sendAsBot:initial.streamerBot.sendAsBot === true}, chatOverlay: normalizeChatOverlay(initial.chatOverlay), chatWindow: normalizeChatWindow(initial.chatWindow), ...normalizeFacts(initial), companion: normalizeCompanionPrefs(initial.companion) };
    const setup = normalizeStreamerSetup(initial.streamerSetup);
    if (setup) this.settings.streamerSetup = setup;
    else delete this.settings.streamerSetup;
    this.path = join(initial.dataDir, 'settings.json');
  }

  get(): NakamaSettings {
    return this.settings;
  }

  /** The Streamer.bot password: read for the connection, the bug report's cuts and the public view. */
  sbPassword(): SbPassword {
    return this.sb;
  }

  /**
   * The one writer of settings.json. The Streamer.bot password is never written from memory; the only copy that
   * can be written is the plain one of an UNFINISHED move (`carried()`), so a save before the move is proven can
   * never lose it. Once the key store holds it, no save writes the field again.
   */
  private async write(next: NakamaSettings): Promise<void> {
    const { password: _never, ...streamerBot } = next.streamerBot as NakamaSettings['streamerBot'] & { password?: unknown };
    const carry = this.sb.carried();
    const onDisk = { ...next, streamerBot: carry ? { ...streamerBot, password: carry } : streamerBot };
    await atomicWriteFile(this.path, JSON.stringify(onDisk, null, 2));
    this.sb.settingsWritten();
  }

  /** Deep-merge a patch over current settings, persist, return the result. */
  update(patch: SettingsPatch): Promise<NakamaSettings> {
    return this.serialize(() => this.applyPatch(patch));
  }

  private async applyPatch(patch: SettingsPatch): Promise<NakamaSettings> {
    if (patch.streamerBot?.sendAsBot !== undefined && typeof patch.streamerBot.sendAsBot !== 'boolean') {
      throw Object.assign(new Error('sendAsBot must be a boolean'), {statusCode:400});
    }
    // Wake mode (design §E): checked whole before anything is written; a patch's `wake` replaces the stored object.
    const wakePatch = (patch.conversation as { wake?: unknown } | undefined)?.wake;
    const wake = wakePatch === undefined ? undefined : readWakeSettings(wakePatch);
    // "Save everything heard" (desktop mode): a boolean or nothing; refused whole like `wake.on`.
    const saveHeard = (patch.conversation as { saveHeard?: unknown } | undefined)?.saveHeard;
    if (saveHeard !== undefined && typeof saveHeard !== 'boolean') throw badSetting('conversation.saveHeard must be a boolean');
    const agentUpdates = (patch.conversation as { agentUpdates?: unknown } | undefined)?.agentUpdates;
    if (agentUpdates !== undefined && !(typeof agentUpdates === 'string' && (AGENT_UPDATES as readonly string[]).includes(agentUpdates))) {
      throw badSetting('conversation.agentUpdates must be "start, middle and end" or "end only"');
    }
    const audio = patch.audio === undefined ? undefined : patchAudio(this.settings.audio, patch.audio);
    // The data CLI's two timers: one timer may be patched alone; each is clamped here and on read.
    if (patch.dataCli !== undefined && !isRecord(patch.dataCli)) throw badSetting('dataCli must be an object');
    const dataCli = patch.dataCli === undefined ? undefined : readDataCliTimers({ ...readDataCliTimers(this.settings.dataCli), ...patch.dataCli });
    const password = passwordAction(patch.streamerBot);
    const next: NakamaSettings = {
      ...this.settings,
      chatOverlay: normalizeChatOverlay(patch.chatOverlay, normalizeChatOverlay(this.settings.chatOverlay)),
      chatWindow: normalizeChatWindow(patch.chatWindow, normalizeChatWindow(this.settings.chatWindow)),
      streamerBot: patchStreamerBot(this.settings.streamerBot, patch.streamerBot),
      defaultCooldowns: { ...this.settings.defaultCooldowns, ...(patch.defaultCooldowns ?? {}) },
      conversation: { ...this.settings.conversation, ...withoutResetMarker(patch.conversation), ...(wake ? { wake } : {}) },
      ...(audio ? { audio } : {}),
      ...(dataCli ? { dataCli } : {}),
      // A patch never writes `security`: the helper lock is fixed and the layer's channels are setSecurity's alone.
      security: lockHelperSafeMode(this.settings.security),
      companion: patch.companion !== undefined
        ? patchCompanionPrefs(normalizeCompanionPrefs(this.settings.companion), patch.companion)
        : normalizeCompanionPrefs(this.settings.companion),
      ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
      ...(patch.anonymizeViewers !== undefined ? { anonymizeViewers: patch.anonymizeViewers } : {}),
    };
    // Clamp the conversation silence window to the supported UI range (0.5–5 s); unreadable is the default (settings/silence.ts).
    next.conversation.silenceMs = clampSilenceMs(next.conversation.silenceMs);
    // Normalise bot usernames — trim, drop blanks, dedupe (case-insensitive).
    if (patch.streamerBot?.botUsernames) {
      const seen = new Set<string>();
      next.streamerBot.botUsernames = patch.streamerBot.botUsernames
        .map((u) => u.trim())
        .filter((u) => {
          if (!u) return false;
          const k = u.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
    }
    // The password goes to the key store FIRST: a refused save leaves settings.json as it was.
    if (password?.kind === 'save') await this.sb.save(password.value);
    else if (password?.kind === 'clear') await this.sb.clear();
    await this.write(next);
    this.settings = next;
    logger.info({ path: this.path }, 'settings updated');
    return next;
  }
}
