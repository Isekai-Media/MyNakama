/** One persistent spoken conversation. Capture generations never span dragon speech. */
import type { SttProvider } from '../avatar/speech/stt.ts';
import type { MicWhy } from '@nakama/contracts/voice';
import { ASK_MAX_MS, FOLLOW_UP_MS, type ConverseWake, type WakeContextLine } from '@nakama/contracts/brain';
import type { HeardBody, HeardReason } from '@nakama/contracts/events';
import { WAKE_CONTEXT_MS, WakeGate, endsWithCancel } from '../voice/wakeGate.ts';
import { toGateConfig, type WakeConfig } from '../voice/wakeConfig.ts';
import { wakeContext } from '../api/avatar.ts';
export type TalkState = 'off' | 'listening' | 'thinking' | 'speaking';
/** Wake mode's mark, for the chat window to draw: `waiting` for a call, `heard` you (an ask is being taken
 *  or answered), `listening` in the follow-up window. Absent with wake mode off. */
export const WAKE_MARKS = ['waiting', 'heard', 'listening'] as const;
export type WakeMark = (typeof WAKE_MARKS)[number];
export interface TalkView { state: TalkState; heard: string; reply: string; turnMs: number; error: string | null; wake?: WakeMark }
/** `asked`: the daemon says the reply waits on the streamer (the Brain's ASKED line, or a parked asks-first row). */
export interface ConverseOutcome { ok: boolean; reply?: string; skipped?: boolean; error?: string; asked?: boolean }
/** Wake mode's two doors out of the page: save a sentence as heard, or send a woken (or follow-up) ask. */
interface WakeLoopDeps {
  heard(body: HeardBody): Promise<unknown>;
  /** `wake` on a woken ask; absent on the one follow-up sentence inside the window. */
  converse(text: string, wake: ConverseWake | undefined, trace?: string): Promise<ConverseOutcome>;
}
export interface ConversationLoopDeps {
  stt: SttProvider;
  /** `trace` = the dev-event trace of the thought's last final, echoed so the daemon joins the turn exactly (dev events on only). */
  converse(text: string, trace?: string): Promise<ConverseOutcome>;
  speaking(): Promise<{ speaking: boolean; queued: number }>;
  warm(): void;
  silenceMs(): Promise<number>;
  onChange(view: TalkView): void;
  /** Present: wake mode can be switched on (by `start`'s config). Absent, or no config: today's path exactly. */
  wake?: WakeLoopDeps;
}
const FILLER_ONLY = /^(?:uh+|u+m+|h+m+|m+hm+|ah+|er+|hmm+|mm+)[.,!?]*$/i;
export const REVERB_GRACE_MS = 300;
const SPEECH_POLL_MS = 400;
const HOLD_MAX_MS = 45_000;
export const DEFAULT_SILENCE_MS = 1500;
const STATUS_TIMEOUT_MS = 5000;
/** After the mouth stops, the room still carries its echo: the daemon refuses a spoken turn for this long
 *  (`SELF_SPEECH_TAIL_MS` in the daemon's `server/routes/avatar.ts`). The follow-up window opens after it. */
export const SELF_SPEECH_TAIL_MS = 2_000;
/** Heard sentences kept for a wake's context: the last WAKE_CONTEXT_MS, at most this many. */
const HEARD_KEPT = 64;
/** A woken ask being taken: its first sentence's id and time, its sentences, the newest trace, the wake, and how long the pause it waits for is (the silence, or a window after a bare call). */
interface Ask { id: string; at: number; parts: string[]; trace?: string; wake?: ConverseWake; waitMs: number }
export class ConversationLoop {
  private view: TalkView = { state: 'off', heard: '', reply: '', turnMs: 0, error: null };
  private finals: string[] = [];
  private partial = '';
  /** The dev-event trace of the newest final in this thought (absent with dev events off). */
  private lastTrace: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private speechTimer: ReturnType<typeof setTimeout> | undefined;
  private requestTimer: ReturnType<typeof setTimeout> | undefined;
  /** The end-of-speech silence until the daemon's setting is read (its default, 1500 ms since 2026-11-22). */
  private silence = DEFAULT_SILENCE_MS;
  private on = false;
  private thinking = false;
  private inputBlocked = false;
  private generation = 0;
  private captureGeneration = 0;
  private speechGeneration = 0;
  private why: MicWhy = 'streamer';
  /** Wake mode: the gate (null = off, today's path), the heard sentences for context, the ask being taken, the window. */
  private wakeGate: WakeGate | null = null;
  private wakeKey = '';
  private heardRows: WakeContextLine[] = [];
  private ask: Ask | null = null;
  private window: 'closed' | 'pending' | 'open' = 'closed';
  private windowTimer: ReturnType<typeof setTimeout> | undefined;
  /** The streamer began speaking while the window was open: that sentence is the answer even when its final lands
   *  after FOLLOW_UP_MS (the 2026-12-05 session, 17:47:42: a long answer begun in the window was finished after it). */
  private answerBegun = false;
  private windowEndsAt = 0;
  /** The pause (D3): the mic's voice is on, finals still owed for sealed thoughts, and
   *  when the voice last stopped. A provider that never reports voice leaves these idle: the pause runs from the final. */
  private voiceOn = false;
  private owed = 0;
  private quietSince: number | undefined;
  private capTimer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly deps: ConversationLoopDeps) {}
  get current(): TalkView { return this.view; }
  /** Why the last stop happened, read by the owner as the view turns off (the mic.closed reason word). */
  get stoppedWhy(): MicWhy { return this.why; }
  /** `wake`: wake mode's resolved config for this session; null (or no `deps.wake`) is today's path. */
  start(requireQuiet = false, wake: WakeConfig | null = null): void {
    if (this.on) return;
    // Before `on`: applying it publishes nothing, so the owner never sees an `off` view with the mic on; the
    // listening view below carries the mark.
    this.setWakeConfig(wake);
    this.generation++; this.on = true; this.thinking = false;
    this.set({ state: 'listening', heard: '', reply: '', error: null, ...(this.wakeGate ? { wake: 'waiting' as const } : {}) });
    this.deps.warm();
    const generation = this.generation;
    void this.deps.silenceMs().then(ms => { if (generation === this.generation) this.silence = ms; }, () => undefined);
    if (requireQuiet) { this.set({ state: 'speaking' }); this.waitForQuiet(); }
    else this.capture();
  }
  /** Off/Stop never flushes a last thought into a stopped or replaced persona. */
  stop(error: string | null = null, why: MicWhy = 'streamer'): void {
    this.why = why; this.on = false; this.thinking = false; this.generation++; this.speechGeneration++;
    clearTimeout(this.speechTimer); clearTimeout(this.requestTimer);
    this.dropCapture(); this.closeWindow(); this.heardRows = []; this.wakeGate?.reset();
    this.dropWakeMark();
    this.set({ state: 'off', heard: '', error });
  }
  dispose(): void { this.stop(null, 'unmount'); }
  /**
   * Switch wake mode (at start, or for the open mic when the settings' toggle changes). A config that cannot build a
   * gate is wake off. The talk heard so far stays for the next call's context.
   */
  setWakeConfig(wake: WakeConfig | null): void {
    const key = wake && this.deps.wake ? JSON.stringify(wake) : '';
    if (key === this.wakeKey) return;
    this.wakeKey = key; this.wakeGate = null; this.ask = null; this.closeWindow();
    if (wake && key) { try { this.wakeGate = new WakeGate(toGateConfig(wake)); } catch { this.wakeKey = ''; } }
    if (!this.on) return;
    if (this.wakeGate) this.set({ wake: this.thinking ? 'heard' : 'waiting' });
    else if (this.view.wake) { this.dropWakeMark(); this.deps.onChange(this.view); }
  }
  /** Admission changes discard recognition while preserving the logical armed state. */
  setInputBlocked(blocked: boolean): void {
    if (this.inputBlocked === blocked) return;
    this.inputBlocked = blocked;
    if (!this.on) return;
    this.speechGeneration++;
    clearTimeout(this.speechTimer); clearTimeout(this.requestTimer);
    this.dropCapture(); this.set({ heard: '' });
    if (!this.thinking) {
      this.set({ state: 'speaking' });
      if (!blocked) this.waitForQuiet();
    }
  }
  /** Called on EVERY say (including OBS/non-owner) before playback, and on silence. */
  speechActivity(): void {
    if (!this.on) return;
    this.dropCapture();
    // The dragon speaking again ends an open window; one still waiting to open waits for the next quiet.
    if (this.window === 'open') { this.closeWindow(); this.set({ wake: 'waiting' }); }
    else clearTimeout(this.windowTimer);
    if (!this.thinking) { this.set({ state: 'speaking', heard: '' }); this.waitForQuiet(); }
  }
  private dropCapture(): void {
    this.captureGeneration++;
    clearTimeout(this.timer); this.timer = undefined;
    this.finals = []; this.partial = ''; this.lastTrace = undefined; this.ask = null;
    clearTimeout(this.capTimer); this.capTimer = undefined; this.voiceOn = false; this.owed = 0; this.quietSince = undefined;
    // dispose cancels queued recognition; stop would drain it.
    this.deps.stt.dispose?.();
  }
  private capture(): void {
    if (!this.on || this.inputBlocked) return;
    const generation = ++this.captureGeneration;
    const live = () => this.on && generation === this.captureGeneration;
    this.set({ state: 'listening' });
    this.deps.stt.start({
      onVoice: active => {
        if (!live() || this.inputBlocked || !this.wakeGate) return;
        if (active) { this.voiceOn = true; if (this.window === 'open') this.answerBegun = true; if (this.ask) clearTimeout(this.timer); return; }
        this.voiceOn = false; this.owed++; this.quietSince = Date.now();
      },
      onPartial: text => {
        if (!live() || this.inputBlocked) return;
        if (this.wakeGate) { if (this.ask) clearTimeout(this.timer); this.set({ heard: text }); return; }
        this.partial = text; clearTimeout(this.timer); this.set({ heard: this.thought() });
      },
      onFinal: (text, trace) => {
        if (!live() || this.inputBlocked) return;
        if (this.wakeGate) { this.wakeFinal(text, trace); return; }
        if (text) { this.finals.push(text); this.lastTrace = trace; }
        this.partial = ''; this.set({ heard: this.thought() }); clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.send(), this.silence);
      },
      onError: error => { if (live()) this.stop(error, 'stt'); },
    });
  }
  private thought(): string { return [...this.finals, this.partial].join(' ').replace(/\s+/g, ' ').trim(); }
  private async send(): Promise<void> {
    this.timer = undefined;
    if (!this.on || this.thinking || this.inputBlocked) return;
    const text = this.thought(), trace = this.lastTrace; this.finals = []; this.partial = ''; this.lastTrace = undefined;
    if (!text || FILLER_ONLY.test(text)) { this.set({ heard: '' }); return; }
    // The echo is sent only when the daemon gave one (dev events on): off, the call is exactly as before.
    await this.turn(text, () => (trace ? this.deps.converse(text, trace) : this.deps.converse(text)));
  }
  /** One spoken turn: think, show the reply, then wait for the mouth to go quiet before listening again. */
  private async turn(text: string, call: () => Promise<ConverseOutcome>): Promise<void> {
    const generation = this.generation;
    this.thinking = true; this.dropCapture();
    this.set({ state: 'thinking', heard: text, error: null });
    const t0 = Date.now();
    let asked = false;
    try {
      const result = await call();
      if (generation !== this.generation) return;
      asked = result.ok && result.asked === true;
      this.set({ turnMs: Date.now() - t0, ...(result.ok
        ? { reply: result.skipped ? '(chose to stay quiet)' : result.reply ?? '' }
        : { error: result.error ?? 'Conversation failed' }) });
    } catch (error) {
      if (generation !== this.generation) return;
      this.set({ error: error instanceof Error ? error.message : 'Conversation failed' });
    }
    if (generation !== this.generation) return;
    this.thinking = false;
    // The pin: the window waits only on the daemon's `asked`, never on a question mark in the reply.
    if (this.wakeGate) { this.window = asked ? 'pending' : 'closed'; this.set({ wake: 'waiting' }); }
    this.set({ state: 'speaking' }); this.waitForQuiet();
  }

  /** Wake mode: every final meets the gate. A call starts an ask; inside the window one sentence is the ask; anything
   *  else is saved as heard, never sent. */
  private wakeFinal(text: string, trace?: string): void {
    this.owed = Math.max(0, this.owed - 1);
    const said = (text ?? '').trim();
    if (!said || FILLER_ONLY.test(said)) { this.armPause(); if (Date.now() >= this.windowEndsAt) this.windowTimeUp(); return; }
    const now = Date.now(), id = crypto.randomUUID();
    this.set({ heard: said });
    if (this.ask) { // the ask goes on in this sentence, up to the pause ("Draggy, what's today's" … "date")
      this.ask.parts.push(said); if (trace) this.ask.trace = trace;
      this.ask.waitMs = this.silence; this.armPause(); return;
    }
    const result = this.wakeGate!.update({ id, text: said, at: now, final: true });
    if (result.kind === 'cancel') { this.closeWindow(); this.saveHeard(id, said, now, 'cancel'); this.set({ wake: 'waiting' }); return; }
    if (result.kind === 'wake' || result.kind === 'called') {
      this.closeWindow();
      // The whole named sentence is the ask (D2); the heard sentences of the 30 s before it are its context.
      // A bare call waits a window's length for the ask; a call with its ask waits only for the pause.
      this.startAsk({ id, at: now, parts: [result.ask], ...(trace ? { trace } : {}), wake: { id: crypto.randomUUID(), contextIds: wakeContext(this.heardRows, now) }, waitMs: result.kind === 'called' ? FOLLOW_UP_MS : this.silence });
      return;
    }
    if (this.window === 'open') { // the one free sentence after an asked reply
      this.closeWindow();
      this.startAsk({ id, at: now, parts: [said], ...(trace ? { trace } : {}), waitMs: this.silence }); return;
    }
    this.saveHeard(id, said, now, 'asleep');
  }
  /** An ask begins: it is held for the pause, and sent anyway at ASK_MAX_MS (a run-on ask). */
  private startAsk(ask: Ask): void {
    this.ask = ask; this.set({ wake: 'heard' });
    clearTimeout(this.capTimer); this.capTimer = setTimeout(() => void this.sendAsk(), ASK_MAX_MS);
    this.armPause();
  }
  /** Arms the send for the pause: never while the mic hears voice or owes a final; the wait runs from when the voice
   *  stopped (or from now, for a provider that never reports voice). */
  private armPause(): void {
    clearTimeout(this.timer);
    if (!this.ask || this.voiceOn || this.owed > 0) return;
    const waited = this.quietSince === undefined ? 0 : Date.now() - this.quietSince;
    this.timer = setTimeout(() => void this.sendAsk(), Math.max(0, this.ask.waitMs - waited));
  }
  private async sendAsk(): Promise<void> {
    this.timer = undefined; clearTimeout(this.capTimer); this.capTimer = undefined;
    const ask = this.ask; this.ask = null;
    if (!ask || !this.on || this.thinking || this.inputBlocked) return;
    const text = ask.parts.join(' ').replace(/\s+/g, ' ').trim();
    // A way out at the end takes the whole ask back, even when it came as a sentence of its own.
    if (endsWithCancel(text)) { this.saveHeard(ask.id, text, ask.at, 'cancel'); this.set({ wake: 'waiting', heard: '' }); return; }
    const wake = this.deps.wake!;
    await this.turn(text, () => (ask.trace ? wake.converse(text, ask.wake, ask.trace) : wake.converse(text, ask.wake)));
  }
  /** Saved only, never sent. An asleep sentence is kept for the next call's context; a cancel is not. */
  private saveHeard(id: string, text: string, heardAt: number, reason: HeardReason): void {
    void Promise.resolve().then(() => this.deps.wake!.heard({ id, text, heardAt, reason })).catch(() => undefined);
    if (reason !== 'asleep') return;
    this.heardRows = [...this.heardRows, { heardId: id, text, heardAt }].filter(row => row.heardAt >= heardAt - WAKE_CONTEXT_MS).slice(-HEARD_KEPT);
  }
  /** The follow-up window, once the mouth is quiet: it opens when the self-speech tail has passed and lasts
   *  FOLLOW_UP_MS, then goes back to waiting. A sentence the streamer BEGAN inside it is still its answer
   *  (`windowTimeUp`). */
  private openWindowAfterTail(): void {
    if (this.window !== 'pending') return;
    clearTimeout(this.windowTimer);
    this.windowTimer = setTimeout(() => {
      if (!this.on || this.window !== 'pending') return;
      this.window = 'open'; this.answerBegun = this.voiceOn; this.windowEndsAt = Date.now() + FOLLOW_UP_MS;
      this.set({ wake: 'listening' });
      this.windowTimer = setTimeout(() => this.windowTimeUp(), FOLLOW_UP_MS);
    }, Math.max(0, SELF_SPEECH_TAIL_MS - REVERB_GRACE_MS));
  }
  /** The window's time is up: it closes, unless an answer begun inside it is still spoken or its final still owed;
   *  then that answer's final decides (it is the answer, or a filler and the window closes). */
  private windowTimeUp(): void {
    if (this.window !== 'open') return;
    if (this.answerBegun && (this.voiceOn || this.owed > 0)) {
      // Held for that answer's final, never longer than a run-on ask: a final that never comes does not leave it open.
      clearTimeout(this.windowTimer);
      this.windowTimer = setTimeout(() => { if (this.window === 'open') { this.closeWindow(); this.set({ wake: 'waiting' }); } }, ASK_MAX_MS);
      return;
    }
    this.closeWindow(); this.set({ wake: 'waiting' });
  }
  private closeWindow(): void { clearTimeout(this.windowTimer); this.windowTimer = undefined; this.window = 'closed'; this.answerBegun = false; }
  private dropWakeMark(): void { if ('wake' in this.view) { const { wake: _wake, ...view } = this.view; this.view = view; } }
  /** A fresh all-lane read, then reverb grace and another read. Unknown/timeout fails closed. */
  private waitForQuiet(): void {
    if (!this.on || this.thinking || this.inputBlocked) return;
    clearTimeout(this.speechTimer); clearTimeout(this.requestTimer);
    const generation = ++this.speechGeneration;
    const deadline = Date.now() + HOLD_MAX_MS;
    const live = () => this.on && !this.thinking && !this.inputBlocked && generation === this.speechGeneration;
    let quietSince: number | null = null;
    const poll = async () => {
      if (!live()) return;
      this.requestTimer = setTimeout(() => { if (live()) this.stop('Speech status unavailable; mic off', 'status'); }, STATUS_TIMEOUT_MS);
      try {
        const state = await this.deps.speaking();
        if (!live()) return;
        clearTimeout(this.requestTimer);
        if (Date.now() >= deadline) { this.stop('Speech did not finish; mic off', 'stuck'); return; }
        if (state.speaking || state.queued > 0) quietSince = null;
        else if (quietSince === null) quietSince = Date.now();
        else if (Date.now() - quietSince >= REVERB_GRACE_MS) { this.capture(); this.openWindowAfterTail(); return; }
        this.speechTimer = setTimeout(() => void poll(), quietSince === null ? SPEECH_POLL_MS : REVERB_GRACE_MS);
      } catch { if (live()) this.stop('Speech status unavailable; mic off', 'status'); }
    };
    void poll();
  }
  private set(patch: Partial<TalkView>): void { this.view = { ...this.view, ...patch }; this.deps.onChange(this.view); }
}
