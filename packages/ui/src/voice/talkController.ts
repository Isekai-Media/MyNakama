import { ConversationLoop, REVERB_GRACE_MS, type ConversationLoopDeps, type TalkView } from '../components/conversationLoop.ts';
import type { VoiceControlSnapshot } from '../api/voiceControl.ts';
import type { MicEventLine, MicWhy } from '@nakama/contracts/voice';
import type { SpeechLossWhy } from './player.ts';
import type { ConverseWake } from '@nakama/contracts/brain';
import type { HeardBody } from '@nakama/contracts/events';
import { postConverse, postHeard } from '../api/avatar.ts';
import { loadWakeConfig, type WakeConfig } from './wakeConfig.ts';
import type { ConverseOutcome } from '../components/conversationLoop.ts';

/** How long an open mic waits for a dropped speech companion (the desk's audio player retries every 5 s). */
export const SPEECH_RETURN_MS = 30_000;
const SPEECH_WAITING = 'Waiting for the dragon’s voice to reconnect; the mic listens again on its own';
export const SPEECH_LOST_MIC_OFF = 'The dragon’s voice did not come back; mic off. Press Talk to try again.';

export interface TalkGate { personaId?: string; known: boolean; running: boolean; held: boolean; detail?: string }
export interface LocalAuditionState { busy: boolean; error: string | null; settledAt?: number }
/** `waiting`: the mic is on but paused, with the plain reason (a dropped speech companion). */
export interface TalkSnapshot { micOn: boolean; starting: boolean; gate: TalkGate; view: TalkView; activityReady: boolean; voice: VoiceControlSnapshot | null; localAudition?: LocalAuditionState; waiting?: string }
export const EMPTY_TALK: TalkSnapshot = {
  micOn: false, starting: false, activityReady: false, voice: null,
  gate: { known: false, running: false, held: true },
  view: { state: 'off', heard: '', reply: '', turnMs: 0, error: null },
};
export function talkUnavailable(gate: TalkGate): string | null {
  if (!gate.known) return 'Checking the conversation persona';
  if (!gate.personaId) return 'Start a persona before talking';
  if (!gate.running) return 'Start the persona before talking';
  if (gate.held) return 'Replies paused until the self-check passes';
  return null;
}
export function talkVoiceUnavailable(voice: VoiceControlSnapshot | null): string | null {
  if (!voice) return 'Voice status unavailable';
  if (voice.error) return 'Voice unavailable';
  if (voice.mode === 'off') return 'Start voice before talking';
  if (voice.changing) return 'Voice is changing';
  return null;
}
export function canStartTalk(state: TalkSnapshot): boolean {
  return !state.micOn && !state.starting && state.activityReady && !state.localAudition?.busy && !state.localAudition?.error && !talkUnavailable(state.gate) && !talkVoiceUnavailable(state.voice);
}
interface Deps extends Omit<ConversationLoopDeps, 'onChange' | 'wake'> {
  readGate(): Promise<TalkGate>;
  onChange(state: TalkSnapshot): void;
  /** One session-log line per mic or speech-companion change (the words are the contract's, `@nakama/contracts/voice`). */
  log?(line: MicEventLine): void;
  /** Wake mode. Each defaults to the daemon itself, so the host needs no change: the persona's wake config
   *  (null = off), the heard route, and the converse call that carries a wake. */
  wakeConfig?(personaId: string): Promise<WakeConfig | null>;
  heard?(body: HeardBody): Promise<unknown>;
  converseWoken?(text: string, wake: ConverseWake | undefined, trace?: string): Promise<ConverseOutcome>;
}
/** One owner per main Layout. Controls subscribe; they never create or dispose capture. */
export class TalkController {
  private state: TalkSnapshot = { ...EMPTY_TALK };
  private epoch = 0;
  private needsQuiet = false;
  private closeWhy: MicWhy = 'streamer';
  private openedAt = 0;
  /** The persona the open mic talks to: a close names it even when the gate has already moved on. */
  private openedFor: string | undefined;
  private lostAt: number | null = null;
  private lostTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly loop: ConversationLoop;
  constructor(private readonly deps: Deps) {
    /** Every spoken turn, woken or not, first re-reads the persona: a stopped or swapped one gets nothing. */
    const guarded = async (send: () => Promise<ConverseOutcome>): Promise<ConverseOutcome> => {
      const epoch = this.epoch, personaId = this.state.gate.personaId;
      const gate = await deps.readGate();
      if (epoch !== this.epoch || !this.state.micOn || this.inputUnavailable()) return { ok: false, error: 'Mic input discarded' };
      this.updateGate(gate);
      if (!this.state.micOn || gate.personaId !== personaId || talkUnavailable(gate)) return { ok: false, error: 'Persona is not ready for Talk' };
      return send();
    };
    // The daemon defaults are looked up only when wake mode actually uses them: with wake off nothing here touches
    // the heard route or the woken converse, not even to read the binding (it was once read at construction).
    const converseWoken = (...args: [text: string, wake: ConverseWake | undefined, trace?: string]) =>
      (deps.converseWoken ? deps.converseWoken(...args) : postConverse(args[0], undefined, args[2], args[1]));
    const heard = (body: HeardBody) => (deps.heard ?? postHeard)(body);
    this.loop = new ConversationLoop({ ...deps,
      converse: (text, trace) => guarded(() => (trace ? deps.converse(text, trace) : deps.converse(text))),
      wake: {
        // A heard row names the persona the mic talks to.
        heard: body => { const personaId = this.state.gate.personaId; return heard(personaId ? { ...body, personaId } : body); },
        converse: (text, wake, trace) => guarded(() => (trace ? converseWoken(text, wake, trace) : converseWoken(text, wake))),
      },
      onChange: view => {
        if (view.state === 'off') { this.closeWhy = this.loop.stoppedWhy; this.endWait(); }
        this.set({ view, ...(view.state === 'off' ? { micOn: false } : {}) });
      },
    });
  }
  get current(): TalkSnapshot { return this.state; }
  updateVoice(voice: VoiceControlSnapshot | null): void {
    const previous = this.state.voice;
    const changed = previous?.mode !== voice?.mode || previous?.changing !== voice?.changing || previous?.error !== voice?.error;
    this.set({ voice });
    if (changed) {
      this.epoch++; this.set({ starting: false });
      // A mode snapshot can arrive without the intermediate changing snapshot.
      this.loop.setInputBlocked(true);
    }
    this.loop.setInputBlocked(!!this.inputUnavailable());
    if (!voice || voice.mode === 'off' || voice.error) this.stop(talkVoiceUnavailable(voice), voice?.mode === 'off' ? 'voice-off' : 'voice-error');
  }
  updateLocalAudition(localAudition: LocalAuditionState): void {
    const previous = this.state.localAudition;
    if (!previous && localAudition.settledAt !== undefined && Date.now() - localAudition.settledAt < REVERB_GRACE_MS) this.needsQuiet = true;
    this.set({ localAudition });
    if (previous?.busy !== localAudition.busy || previous?.error !== localAudition.error) {
      this.epoch++; this.set({ starting: false });
      if (localAudition.busy) this.needsQuiet = true;
      this.loop.setInputBlocked(!!this.inputUnavailable());
    }
    if (localAudition.error) this.stop(localAudition.error, 'audition');
  }
  private inputUnavailable(): string | null {
    if (this.state.waiting) return this.state.waiting;
    return this.state.localAudition?.error ?? (this.state.localAudition?.busy ? 'Wait for the voice preview to finish' : talkVoiceUnavailable(this.state.voice));
  }
  updateGate(gate: TalkGate): void {
    const changed = gate.personaId !== this.state.gate.personaId;
    this.set({ gate });
    if ((this.state.micOn || this.state.starting) && (changed || talkUnavailable(gate))) this.stop(talkUnavailable(gate) ?? 'Conversation persona changed; mic off', gate.held && !changed && gate.known && gate.running ? 'held' : 'persona');
  }
  /**
   * The desk's audio player (the speech companion) came or went. A loss pauses an open mic, it never turns it off
   * (the shape the speech prototype proved: only the streamer or a failed start turns a mic off); the return resumes listening.
   * A loss that outlasts SPEECH_RETURN_MS turns the mic off with one plain message.
   */
  activityConnection(connected: boolean, why: SpeechLossWhy = 'socket'): void {
    const was = this.state.activityReady;
    this.set({ activityReady: connected });
    if (!connected) {
      if (was) { this.lostAt = Date.now(); this.log('speech.lost', why); }
      if (this.state.starting) { this.stop('Speech connection unavailable; mic off'); return; }
      if (this.state.micOn && !this.state.waiting) {
        this.epoch++;
        this.set({ waiting: SPEECH_WAITING });
        this.lostTimer = setTimeout(() => { this.lostTimer = undefined; this.stop(SPEECH_LOST_MIC_OFF, 'speech-lost'); }, SPEECH_RETURN_MS);
        this.loop.setInputBlocked(true);
      }
      return;
    }
    if (was) return;
    if (this.lostAt !== null) { this.log('speech.back', 'returned', Date.now() - this.lostAt); this.lostAt = null; }
    if (this.state.waiting) { this.epoch++; this.endWait(); }
  }
  /**
   * Every end of a wait (the return, a Stop, the timeout, a loop-side close) lifts the wait's input block by
   * recomputing it from the current admission state, never by waiting for another voice snapshot to arrive.
   */
  private endWait(): void {
    clearTimeout(this.lostTimer); this.lostTimer = undefined;
    if (this.state.waiting) this.set({ waiting: undefined });
    this.loop.setInputBlocked(!!this.inputUnavailable());
  }
  speechActivity(): void {
    if (this.state.starting) { this.stop('Wait for the dragon to finish speaking'); return; }
    this.epoch++; this.loop.speechActivity();
  }
  async start(): Promise<void> {
    if (this.state.micOn || this.state.starting) return;
    if (this.inputUnavailable()) { this.stop(this.inputUnavailable()); return; }
    const epoch = ++this.epoch;
    this.set({ starting: true });
    try {
      const gate = await this.deps.readGate();
      if (epoch !== this.epoch || this.inputUnavailable()) return;
      this.set({ gate });
      const reason = talkUnavailable(gate);
      if (reason || !this.state.activityReady) { this.stop(reason ?? 'Speech connection unavailable; mic off'); return; }
      const speech = await this.deps.speaking();
      if (epoch !== this.epoch || this.inputUnavailable()) return;
      if (speech.speaking || speech.queued > 0) { this.stop('Wait for the dragon to finish speaking'); return; }
      const wake = await this.readWake(gate.personaId);
      if (epoch !== this.epoch || this.inputUnavailable()) return;
      this.set({ micOn: true }); this.loop.start(this.needsQuiet, wake); this.needsQuiet = false;
    } catch { if (epoch === this.epoch) this.stop('Conversation status unavailable; mic off'); }
    finally { if (epoch === this.epoch) this.set({ starting: false }); }
  }
  stop(error: string | null = null, why: MicWhy = 'streamer'): void {
    this.epoch++; this.closeWhy = why;
    this.set({ micOn: false, starting: false }); this.loop.stop(error, why);
    // After the loop is off, so lifting the block only clears the flag and never re-arms a quiet read.
    this.endWait();
  }
  dispose(): void { this.stop(null, 'unmount'); this.loop.dispose(); }
  /** The wake config for a persona; one that cannot be read is wake off, never a refused mic. */
  private async readWake(personaId: string | undefined): Promise<WakeConfig | null> {
    if (!personaId) return null;
    try { return await (this.deps.wakeConfig ?? loadWakeConfig)(personaId); } catch { return null; }
  }
  /** Re-read wake mode for the open mic (the settings toggle calls this after it writes the setting). */
  async refreshWake(): Promise<void> {
    const personaId = this.state.gate.personaId;
    const wake = await this.readWake(personaId);
    if (this.state.micOn && personaId === this.state.gate.personaId) this.loop.setWakeConfig(wake);
  }
  private log(evt: MicEventLine['evt'], why: MicWhy, ms?: number, persona = this.state.gate.personaId): void {
    this.deps.log?.({ evt, why, ...(persona ? { persona } : {}), ...(ms === undefined ? {} : { ms }) });
  }
  private set(patch: Partial<TalkSnapshot>): void {
    const was = this.state.micOn;
    this.state = { ...this.state, ...patch };
    if (!was && this.state.micOn) { this.openedAt = Date.now(); this.openedFor = this.state.gate.personaId; this.log('mic.opened', 'streamer'); }
    else if (was && !this.state.micOn) this.log('mic.closed', this.closeWhy, Date.now() - this.openedAt, this.openedFor);
    this.deps.onChange(this.state);
  }
}
