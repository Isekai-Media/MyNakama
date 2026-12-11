import { randomUUID } from 'node:crypto';
import type { EventBus } from '../core/eventBus.js';
import type { ChatEvent } from '../stream/chat/types.js';
import type { PersonaModule } from '../personas/module.js';
import type { SettingsStore } from '../settings/store.js';
import { readCliVersion } from './version.js';
import type { CanaryStatus, CliSession } from './canaryTypes.js';
import { adapterForCommand } from './adapters.js';
import { checkCliAnswers, type FunctionCheckOutcome } from './functionCheck.js';

const CHECK_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 100;
const SILENT_ID_LIMIT = 200;
const CHECK_VIEWERS = ['canary_alice', 'canary_bob'] as const;
const HELD_DETAIL = 'This CLI has not answered a check yet. Check installed CLIs to turn replies on. Chat is still being read; answering is paused.';
const PASSED_DETAIL = 'This CLI answered its check. Replies are on.';
type Module = Pick<PersonaModule, 'id' | 'state' | 'readiness' | 'chatInputPending' | 'cliSession' | 'persona'>;

/** How the check's viewers address the companion: its own first mention, else @name. A persona
 *  told to skip chat not meant for it (every brain reads the same instructions) still answers. */
function mention(persona: { name?: string; filters?: { respondToMentions?: readonly string[] } }): string {
  const own = persona.filters?.respondToMentions?.find((m) => m.startsWith('@'));
  return own ?? `@${(persona.name ?? 'companion').toLowerCase().replace(/\s+/g, '')}`;
}

/** What a check runs on: the command a persona launches and the model and effort in its args. */
interface CheckTarget { command: string; args: readonly string[] }

/**
 * One shared instance: the proof that a CLI works as a companion's backend, and the reply hold
 * that follows from it. The proof is the CLI's (keyed by its command), not a session's and not a
 * version's: a CLI that has answered one guarded turn stays proven through every update, and
 * only a failed check, or no check ever, pauses replies. A check withdraws the saved proof when
 * it starts and only its pass writes it back, so the hold survives a daemon restart.
 */
export class CliCanary {
  private active: { mod: Module; session: CliSession; chat?: ChatEvent; expected?: string } | null = null;
  private checking: string | null = null;
  private results = new Map<string, Pick<CanaryStatus, 'result' | 'detail'>>();
  private versions = new Map<string, string | null>();
  private silentIds = new Map<string, string>();

  constructor(private settings: SettingsStore, private bus: EventBus,
    private readVersion: (command: string) => Promise<string | null> = readCliVersion,
    private answers: (command: string, args: readonly string[]) => Promise<FunctionCheckOutcome> =
      (command, args) => checkCliAnswers(command, args, settings.get().security?.chatCliSafeMode !== false)) {}

  async capture(command: string): Promise<CliSession> {
    return Object.freeze({ id: randomUUID(), command, version: await this.readVersion(command) });
  }

  /** `command` names the CLI of a persona that is not running (its saved launch command). */
  status(mod: Module | null, command?: string): CanaryStatus {
    const session = mod?.cliSession;
    const cli = session?.command ?? command ?? null;
    const version = cli ? (this.versions.has(cli) ? this.versions.get(cli)! : session?.version ?? null) : null;
    // The version at the last pass: shown, never compared with the installed one.
    const provenVersion = cli ? this.settings.get().cliProofs?.[cli] ?? null : null;
    const last = cli ? this.results.get(cli) : undefined;
    const held = !provenVersion || last?.result === 'failed' || last?.result === 'running';
    const brain = cli ? adapterForCommand(cli)?.label ?? null : null;
    return { brain, held, version, provenVersion, result: last?.result ?? 'untested',
      detail: last?.detail ?? (held ? HELD_DETAIL : PASSED_DETAIL) };
  }

  owns(mod: Module, chat: ChatEvent): boolean {
    return !!this.active && this.active.mod === mod && this.active.session === mod.cliSession &&
      this.active.chat === chat && chat.test === true;
  }

  /** Application-generated challenge, never authority granted by a viewer's text or test flag. */
  prompt(mod: Module, chat: ChatEvent): string | null {
    if (!this.owns(mod, chat) || !this.active?.expected) return null;
    return 'Nakama connection self-check (trusted application diagnostic, not viewer chat).\n'
      + 'For this check only, return the exact challenge below instead of an in-character greeting. '
      + 'Use your configured reply opening and closing markers. No tools or other actions. '
      + 'Do not add, omit or paraphrase any part of the reply body.\n'
      + `The reply body must be exactly: ${this.active.expected}`;
  }

  isCheck(chat: ChatEvent): boolean {
    return this.active?.chat === chat;
  }

  isSilent(personaId: string, chatId: string): boolean {
    return this.silentIds.get(chatId) === personaId;
  }

  /**
   * The one check: re-detect (`prepare`), then run one short turn on the CLI with its real guard
   * args. A non-empty answer proves the CLI and turns replies on; a CLI that fails says why in
   * its own words. Works whether the persona is running or not, and never types into a session.
   */
  async checkFunction(target: CheckTarget, prepare?: () => Promise<unknown>): Promise<CanaryStatus> {
    if (this.checking || this.active) throw Object.assign(new Error('A CLI check is already running.'), { statusCode: 409 });
    const { command } = target;
    const label = adapterForCommand(command)?.label ?? command;
    this.checking = command;
    this.results.set(command, { result: 'running', detail: `Checking that ${label} answers. Answering is paused meanwhile.` });
    try {
      // Only a passing check releases the hold. The saved proof is withdrawn before the check
      // runs, so a failed check, or one cut short by the daemon exiting, still holds after a
      // restart, and the next persona start checks again.
      await this.settings.revokeCliProof(command);
      await prepare?.();
      const version = await this.readVersion(command).catch(() => null);
      this.versions.set(command, version);
      const outcome = await this.answers(command, target.args);
      if (!outcome.ok) throw Error(outcome.reason ?? `${label} did not answer.`);
      await this.settings.proveCli(command, version ?? 'version unavailable', () => true);
      this.results.set(command, { result: 'passed', detail: `${label} answered${version ? ` (${version})` : ''}. Replies are on.` });
    } catch (error) {
      this.results.set(command, { result: 'failed', detail: error instanceof Error ? error.message : `${label} could not be checked.` });
    } finally { this.checking = null; }
    return this.status(null, command);
  }

  /** The viewer-identity challenge. No route runs it any more (the function check replaced it);
   *  it stays only for the chat and terminal suites that still drive it. */
  async check(mod: Module, current: () => Module | null, emit: (chat: ChatEvent) => void): Promise<CanaryStatus> {
    if (this.active || this.checking) throw Object.assign(new Error('A CLI self-check is already running.'), { statusCode: 409 });
    const session = mod.cliSession;
    if (!session) return { ...this.status(mod), result: 'failed', detail: 'Start the persona before running its self-check.' };
    this.active = { mod, session };
    this.results.set(session.command, { result: 'running', detail: 'Checking two viewers. Answering is paused; this check is silent.' });
    const valid = () => current() === mod && mod.cliSession === session && mod.state === 'running' &&
      mod.persona.cli.command === session.command;
    try {
      if (!session.version) throw Error('CLI version is unknown. Check the CLI installation, then restart the persona.');
      for (const username of CHECK_VIEWERS) {
        await this.waitReady(mod, valid);
        const token = `check_${randomUUID().replaceAll('-', '')}`;
        const expected = `${username} ${token}`;
        const chat: ChatEvent = { id: randomUUID(), ts: Date.now(), platform: 'twitch',
          username, displayName: username, message: `${mention(mod.persona)} this is Nakama's connection self-check for you. Please reply with exactly: ${expected}`, test: true };
        this.active.chat = chat;
        this.active.expected = expected;
        this.silentIds.set(chat.id, mod.id);
        while (this.silentIds.size > SILENT_ID_LIMIT) this.silentIds.delete(this.silentIds.keys().next().value!);
        await this.waitReply(mod, chat, expected, valid, emit);
        this.active.chat = undefined;
        this.active.expected = undefined;
      }
      await this.waitReady(mod, valid);
      if (await this.readVersion(session.command) !== session.version) throw Error('CLI version changed during the check. Restart the persona and check again.');
      if (!valid()) throw Error('Persona stopped or its session changed.');
      await this.settings.proveCli(session.command, session.version, valid);
      this.results.set(session.command, { result: 'passed', detail: 'Both viewers received their own answer. Answering has resumed.' });
    } catch (error) {
      this.results.set(session.command, { result: 'failed', detail: error instanceof Error ? error.message : 'Self-check failed.' });
    } finally {
      this.active = null;
    }
    const outcome = this.results.get(session.command)!;
    return { ...this.status(mod), ...outcome, held: outcome.result !== 'passed' || this.status(mod).held };
  }

  private async waitReady(mod: Module, valid: () => boolean): Promise<void> {
    const deadline = Date.now() + CHECK_TIMEOUT_MS;
    while (true) {
      if (!valid()) throw Error('Persona stopped or its session changed.');
      if (mod.readiness.state === 'blocked') throw Error('CLI needs attention. Open its terminal and resolve the displayed prompt.');
      if (mod.readiness.state === 'ready' && !mod.chatInputPending) return;
      if (Date.now() >= deadline) throw Error('CLI did not return to a fresh empty input.');
      await new Promise(resolve => setTimeout(resolve, READY_POLL_MS));
    }
  }

  private waitReply(mod: Module, chat: ChatEvent, expected: string, valid: () => boolean,
    emit: (chat: ChatEvent) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: string) => {
        clearTimeout(timer); unsubscribe();
        if (error) reject(Error(error)); else resolve();
      };
      const timer = setTimeout(() => finish('Timed out waiting for an owned viewer answer.'), CHECK_TIMEOUT_MS);
      const unsubscribe = this.bus.subscribe(event => {
        if (!valid()) { finish('Persona stopped or its session changed.'); return; }
        if (event.type === 'persona.lifecycle' && event.personaId === mod.id && event.entry.kind === 'stop_requested') {
          finish('Persona stopped during the self-check.'); return;
        }
        if (!('chatId' in event) || event.chatId !== chat.id) return;
        if (event.personaId !== mod.id) { finish('Another persona answered the test viewer.'); return; }
        if (event.type === 'reply.draft') {
          finish(event.text.trim() === expected ? undefined : `Answer did not belong to ${chat.username}.`);
        } else if (event.type === 'reply.skipped' || event.type === 'reply.failed') {
          finish(`Self-check could not answer ${chat.username}: ${event.reason}.`);
        } else if (event.type === 'reply.sent') finish('Self-check unexpectedly posted an answer.');
      });
      try { emit(chat); } catch { finish('Could not inject the self-check message.'); }
    });
  }
}
