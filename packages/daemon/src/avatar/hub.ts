import { randomUUID } from 'node:crypto';
import { logger } from '../core/logger.js';
import { normalizeVoiceOutput, type VoiceOutput, type VoiceOutputSnapshot } from '../voice/controlOutput.js';
import { SILENT_REPLY_MAX_CHARS, type SilentReply, type VoiceMode } from '../voice/controlState.js';
import type { EventBus } from '../core/eventBus.js';
import type { AvatarCommand, AvatarTelemetry, AvatarDiagEntry, EvtSayPhrase, LoadStepSource, SaySpoken, StudioOpWire } from './types.js';
import { SPOKEN_PHRASE_MAX_CHARS, SPOKEN_UTTERANCE_TOPIC, type SpokenUtterance } from '../voice/utterance.js';
import { sanitizeSpoken } from './spokenText.js';
import type { LatencyTracker, LatencyStats } from './latencyTracker.js';
import type { SayEvent, SayObserver } from '../diagnostics/devEvents/voiceOut.js';

const DIAG_RING = 400;
/** A renderer speaks only for the page it runs in: the daemon and the shell time their own steps. */
const RENDERER_LOAD_SOURCES: readonly LoadStepSource[] = ['overlay', 'studio'];
const avatarLog = logger.child({ component: 'avatar' });

/**
 * What a renderer's socket says it is (`source` on `/avatar`; the one-live-dragon contract): the studio's preview, an
 * OBS source (any plain overlay link), the desktop presenter, the humanoid studio, or the Unity sidecar.
 */
const RENDERER_KINDS = ['preview', 'overlay', 'presenter', 'studio', 'unity', 'listen'] as const;
type RendererKind = (typeof RENDERER_KINDS)[number] | 'unknown';
export function rendererKind(source: string | undefined): RendererKind {
  return (RENDERER_KINDS as readonly string[]).includes(source ?? '') ? (source as RendererKind) : 'unknown';
}
/** The OBS dragon's reports the studio reads; a bigger line is not one of them (bytes of JSON). */
const STUDIO_REPORT_MAX = 8192;
/** The load stages an OBS renderer reports (the preview bridge's `PREVIEW_LOAD_STAGES`). */
const STUDIO_LOAD_STAGES = ['model', 'animations', 'stage'] as const;

/** What the studio reads about the OBS dragon (`GET /api/avatar/studio-state`). */
interface StudioSnapshot {
  /** An OBS source is connected: the studio drives it. */
  live: boolean;
  /** A studio is open and live, so the OBS source reports to it. */
  watching: boolean;
  state: Record<string, unknown> | null;
  /** The latest reaction, numbered in arrival order (the studio marks a press with it). */
  reaction: (Record<string, unknown> & { seq: number }) | null;
  loads: Partial<Record<(typeof STUDIO_LOAD_STAGES)[number], Record<string, unknown>>>;
}

/** A connected renderer (the three.js overlay, Studio preview, or Unity sidecar). */
interface RendererConn {
  id: string;
  /** The socket's kind (`RENDERER_KINDS`): 'preview' | 'overlay' | 'presenter' | 'studio' | 'unity', as sent. */
  source: string;
  send: (msg: string) => void;
  /** Force-close this renderer's socket (Studio "kick a stale connection"). */
  close?: () => void;
  /** When it connected (epoch ms) — surfaced so the Studio can tell duplicates apart. */
  since: number;
}

/** Say birthplaces kept (the lane runs one line plus a short queue; older ones are long spoken). */
const SAY_BIRTH_MAX = 32;
/** A line as Pocket hears it, whitespace collapsed: a reported phrase must be part of it. */
const speechKey = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * The identity of a say that arrives with none (a greeting, an alert, a thought, a filler, a studio sample).
 *
 * THE SAY ID CONTRACT. A say id names one spoken line for good: it is the `replyId` of the line's
 * `spoken.utterance` events and the key of its saved row, so it must be unique across daemon restarts, not only
 * within one run. It is minted ONCE, by whoever first names the line (here, or the caller that passes `sayId`:
 * the dispatcher's `r-`, the conversation's `c-`), and is carried unchanged from then on. It is opaque: nothing
 * parses it, orders by it, or reads a meaning from its prefix. Who a line belongs to (persona, session, what it
 * answered) is never worked out from the id.
 */
function mintSayId(): string {
  return `s-${randomUUID()}`;
}

interface AvatarHubDeps {
  bus: EventBus;
  /** Optional round-trip latency tracker (s-voice-latency) — fed by renderer `latency`
   *  telemetry + surfaced in the diagnostics snapshot. */
  latency?: LatencyTracker;
  /** The load timeline (LT1): renderer `loadStep` telemetry goes here, validated field by field. */
  loadSteps?: { ingest(raw: unknown, allowed: readonly LoadStepSource[]): boolean };
  /** The companion's body (`avatar/body.ts`): handed the `ctx` of every `log` line of a drawing renderer (the move
   *  registry and the state line ride there), and told when the last drawing renderer leaves. `newcomer` says the
   *  renderer has had no registry kept yet; the answer is true when this line's registry was kept. */
  body?: { ingest(ctx: unknown, newcomer?: boolean): boolean | void; disconnected(): void };
}

/**
 * The daemon side of the avatar control channel. Tracks connected renderers,
 * broadcasts commands to them, ingests their telemetry, and — critically for
 * observability — records every command-out and telemetry-in into a diagnostics
 * ring + forwards the renderer's own logs into the daemon log. Because the live
 * renderer runs inside an OBS Browser Source (no visible console), this hub is
 * how its activity becomes debuggable.
 */
export class AvatarHub {
  private clients = new Map<string, RendererConn>();
  private readyClients = new Set<string>();
  /** The drawing renderers whose registry the body has kept: a renderer's first one is told apart from a re-send. */
  private bodyClients = new Set<string>();
  private diag: AvatarDiagEntry[] = [];
  private lastReady: AvatarTelemetry | null = null;
  private lastState: AvatarTelemetry | null = null;
  private clientSeq = 0;
  /** Optional say-lane arbiter (AvatarChannel): says become strict FIFO — one mouth, an
   *  alert arriving mid-line QUEUES instead of cancelling the audio (s-voice-in-convo). */
  private channel: import('./avatarChannel.js').AvatarChannel | null = null;
  /** Each arbitrated say's birthplace, by sayId (bounded: the lane holds a handful of lines). */
  private readonly sayBirth = new Map<string, SaySpoken>();
  /** The line the say lane dispatched last: the only one whose phrases can be spoken (talks E1). */
  private onLane: { id: string; speech: string; emitted: Set<number>; owner?: string; audio: string[] } | null = null;
  /** reply.working is on, until draft, sent, skipped or failed. Presenting hides it until the say lane goes idle. */
  private workOn = false;
  private presenting = false;
  private output: VoiceOutput = 'here';
  private outputListeners = new Set<(state: VoiceOutputSnapshot) => void>();
  private voiceMode: VoiceMode = 'on';
  private silentListeners = new Set<(reply: SilentReply) => void>();
  private pendingSay = new Map<string, Extract<AvatarCommand, { cmd: 'say' }>>();
  /** A voiced line went on the lane and its end is not recorded yet (the self-speech tail; `noteMouth`). */
  private mouthBusy = false;
  /** When the mouth last went quiet after a voiced line (epoch ms), or null before the first. Live only. */
  private lastSayEndedAt: number | null = null;
  /** A studio watches the OBS dragon (studioWatch sent on); the OBS dragon's last reports, for the studio. */
  private watching = false;
  private studioState: StudioSnapshot['state'] = null;
  private studioReaction: StudioSnapshot['reaction'] = null;
  private studioLoads: StudioSnapshot['loads'] = {};
  private reactionSeq = 0;

  /** The dev events' say observer (`diagnostics/devEvents/voiceOut.ts`); null with the flag off, so nothing is built or called. */
  private sayObserver: SayObserver | null = null;

  constructor(private deps: AvatarHubDeps) {}

  /** Dev events only: tell `observer` each step and failure of a say line, by its id (never its text). */
  observeSay(observer: SayObserver): void { this.sayObserver = observer; }
  private noteSay(event: SayEvent, sayId?: string): void {
    // A watcher: one that throws never reaches the mouth it watches.
    try { this.sayObserver?.(event, sayId); } catch (err) { avatarLog.warn({ err: String(err) }, 'say observer failed'); }
  }

  /** Attach the say-lane arbiter. Its `send` must be this hub's `broadcast` (raw writer). */
  attachChannel(channel: import('./avatarChannel.js').AvatarChannel): void {
    this.channel = channel;
  }

  /** Is the avatar's mouth busy right now (speaking, or lines still queued)? Ground truth
   *  from the say FIFO — the Studio mic uses this to stay deaf EXACTLY while audio plays
   *  (echo-suppression), instead of guessing from reply length. `lastEndedAt` (additive, absent until a voiced line
   *  has ended) is when the mouth last went quiet: the converse route refuses a spoken turn inside its self-speech tail. */
  sayBusy(): { speaking: boolean; queued: number; lastEndedAt?: number } {
    const busy = this.noteMouth();
    return { ...busy, ...(this.lastSayEndedAt !== null ? { lastEndedAt: this.lastSayEndedAt } : {}) };
  }

  /** Read the say lane and record the busy → idle edge once. Called at every end the hub sees (sayDone, the output cut,
   *  the owner leaving, silence) and from `sayBusy()`, so a line the channel's safety timeout ended is recorded at the
   *  first read that finds the mouth idle (conservative: never earlier than the truth). */
  private noteMouth(): { speaking: boolean; queued: number } {
    const speaking = this.channel?.isBusy('say') ?? false;
    const queued = this.channel?.sayQueueDepth ?? 0;
    if (speaking || queued > 0) return { speaking, queued };
    if (this.mouthBusy) { this.mouthBusy = false; this.lastSayEndedAt = Date.now(); }
    return { speaking, queued };
  }

  get connected(): boolean {
    return this.clients.size > 0;
  }
  /** A drawing renderer is watching; the audio-only desk player cannot show a bubble. */
  get watched(): boolean {
    return this.clients.size > this.countOf('listen');
  }
  get rendererCount(): number {
    return this.clients.size;
  }

  /** Stable socket order breaks ties. An in-flight line is never replayed to a new arrival. */
  private electAudioOwner(): RendererConn | undefined {
    return this.audioRecipients()[0];
  }

  private audioRecipients(): RendererConn[] {
    const clients = [...this.clients.values()].filter(c => c.source !== 'overlay' || this.readyClients.has(c.id));
    const desk = clients.find(c => c.source === 'listen');
    const obs = clients.filter(c => c.source === 'overlay');
    if (this.output === 'here' && desk) return [desk];
    if (this.output === 'both' && desk) return [desk, ...obs];
    if (obs.length) return obs;
    // Prefer ready recipients; legacy overlays without ready still receive and acknowledge speech.
    return desk ? [desk] : (clients.length ? clients : [...this.clients.values()]).slice(0, 1);
  }

  setAudioOutput(choice: VoiceOutput): void {
    const next = normalizeVoiceOutput(choice);
    if (next === this.output) return;
    this.output = next;
    const id = this.onLane?.id;
    this.onLane = null;
    // Cut only this line. A normal silence also clears the queued replies.
    this.broadcast({ v: 1, cmd: 'silence' });
    if (id) this.channel?.notifyDone('say', id);
    this.noteMouth();
    this.publishOutput();
  }

  subscribeSilentReplies(listener: (reply: SilentReply) => void): () => void {
    this.silentListeners.add(listener);
    return () => { this.silentListeners.delete(listener); };
  }

  setVoiceMode(mode: VoiceMode): void {
    if (mode === this.voiceMode) return;
    this.voiceMode = mode;
    if (mode === 'on') return;
    // The FIFO may have shed old items or advanced by timeout without a renderer receipt.
    // Only its current line and newest queued items still belong to this transition.
    const current = this.onLane && this.pendingSay.get(this.onLane.id);
    const depth = this.channel?.sayQueueDepth ?? 0;
    const queued = [...this.pendingSay.values()].filter(cmd => cmd.sayId !== this.onLane?.id);
    const pending = this.channel?.isBusy('say') ? [...(current ? [current] : []), ...(depth ? queued.slice(-depth) : [])] : [];
    this.send({ v: 1, cmd: 'silence' });
    for (const cmd of pending) this.broadcast(cmd);
  }

  private publishSilent(cmd: Extract<AvatarCommand, { cmd: 'say' }>): void {
    this.noteSay('not-voiced', cmd.sayId);
    const birth = cmd.sayId ? this.sayBirth.get(cmd.sayId) : undefined;
    if (!birth?.personaId || !cmd.sayId) return;
    const reply: SilentReply = { personaId: birth.personaId, replyId: cmd.sayId, source: birth.source,
      text: cmd.text.slice(0, SILENT_REPLY_MAX_CHARS), at: Date.now() };
    for (const listener of this.silentListeners) listener(reply);
  }

  outputSnapshot(): VoiceOutputSnapshot {
    const playing = this.channel?.isBusy('say') && this.onLane;
    const recipients = (playing ? playing.audio.map(id => this.clients.get(id)).filter((c): c is RendererConn => !!c) : this.audioRecipients())
      .map(({ id, source }) => ({ id, source }));
    const desk = recipients.some(c => c.source === 'listen'), obs = recipients.some(c => c.source === 'overlay');
    return { choice: this.output, owner: this.audioOwner(), recipients,
      fallback: this.output === 'both' ? !(desk && obs) : this.output === 'here' ? !desk : !obs };
  }

  subscribeOutput(listener: (state: VoiceOutputSnapshot) => void): () => void {
    this.outputListeners.add(listener);
    listener(this.outputSnapshot());
    return () => { this.outputListeners.delete(listener); };
  }

  private publishOutput(): void {
    const state = this.outputSnapshot();
    for (const listener of this.outputListeners) listener(state);
  }

  private audioOwner(): Pick<RendererConn, 'id' | 'source'> | null {
    const owner = (this.channel?.isBusy('say') && this.onLane?.owner && this.clients.get(this.onLane.owner)) || this.electAudioOwner();
    return owner ? { id: owner.id, source: owner.source } : null;
  }

  private ownerLeft(id: string): void {
    if (this.onLane?.owner !== id) return;
    const sayId = this.onLane.id;
    this.onLane = null;
    this.channel?.notifyDone('say', sayId);
    this.noteMouth();
  }

  addClient(send: (msg: string) => void, source = 'unknown', close?: () => void): RendererConn {
    const id = `r${++this.clientSeq}`;
    const conn: RendererConn = { id, source, send, close, since: Date.now() };
    this.clients.set(id, conn);
    avatarLog.info({ id, source, total: this.clients.size }, 'avatar renderer connected');
    this.record({ ts: Date.now(), dir: 'in', kind: 'connect', source });
    // An OBS source joining a studio that already watches is told at once.
    if (this.watching && source === 'overlay') this.sendTo(conn, { v: 1, cmd: 'studioWatch', on: true });
    this.updateWatch();
    this.publishOutput();
    return conn;
  }

  /** How many renderers of this kind are connected. */
  countOf(kind: RendererKind): number {
    let n = 0;
    for (const c of this.clients.values()) if (c.source === kind) n++;
    return n;
  }

  /**
   * Relay one studio control to the OBS source(s), and to no other renderer (the studio's preview is dormant while OBS is
   * live; the presenter is the desk's). Returns how many took it: 0 means no OBS source is connected.
   */
  relayStudio(op: StudioOpWire): number {
    const cmd: AvatarCommand = { v: 1, cmd: 'studio', op };
    this.record({ ts: Date.now(), dir: 'out', kind: 'studio', detail: { op: op.op } });
    let n = 0;
    for (const c of this.clients.values()) if (c.source === 'overlay' && this.sendTo(c, cmd)) n++;
    return n;
  }

  /** The OBS dragon as the studio reads it. */
  studioSnapshot(): StudioSnapshot {
    return { live: this.countOf('overlay') > 0, watching: this.watching, state: this.studioState, reaction: this.studioReaction, loads: { ...this.studioLoads } };
  }

  /** The watch is on while a studio (its preview) and an OBS source are both connected; a change tells the OBS sources,
   *  and the watch going off forgets what they reported. */
  private updateWatch(): void {
    const on = this.countOf('preview') > 0 && this.countOf('overlay') > 0;
    if (on === this.watching) return;
    this.watching = on;
    for (const c of this.clients.values()) if (c.source === 'overlay') this.sendTo(c, { v: 1, cmd: 'studioWatch', on });
    if (!on) {
      this.studioState = null;
      this.studioReaction = null;
      this.studioLoads = {};
    }
  }

  private sendTo(conn: RendererConn, cmd: AvatarCommand): boolean {
    try {
      conn.send(JSON.stringify(cmd));
      return true;
    } catch (err) {
      avatarLog.warn({ err, id: conn.id }, 'avatar command send failed');
      return false;
    }
  }

  /** Keep one of the OBS dragon's reports (from an OBS source only, and only a small one). */
  private keepStudioReport(msg: Record<string, unknown>, raw: string, conn: RendererConn | undefined): void {
    if (conn?.source !== 'overlay' || raw.length > STUDIO_REPORT_MAX) return;
    const { v: _v, evt, ...body } = msg;
    if (evt === 'studioState') this.studioState = body;
    else if (evt === 'studioReaction') this.studioReaction = { ...body, seq: ++this.reactionSeq };
    else if (evt === 'studioLoad') {
      const stage = (STUDIO_LOAD_STAGES as readonly unknown[]).includes(body.stage) ? (body.stage as (typeof STUDIO_LOAD_STAGES)[number]) : null;
      if (stage) this.studioLoads = { ...this.studioLoads, [stage]: body };
    }
  }

  removeClient(id: string): void {
    const conn = this.clients.get(id);
    if (!conn) return;
    this.clients.delete(id);
    this.readyClients.delete(id);
    this.bodyClients.delete(id);
    this.ownerLeft(id);
    this.noteSay('renderer-closed');
    avatarLog.info({ id, source: conn.source, total: this.clients.size }, 'avatar renderer disconnected');
    if (!this.watched) this.deps.body?.disconnected();
    this.record({ ts: Date.now(), dir: 'in', kind: 'disconnect', source: conn.source });
    this.updateWatch();
    this.publishOutput();
  }

  /** Force-close a specific renderer (Studio kicks a stale/duplicate OBS source).
   *  Closes the socket; the socket's own 'close' handler then calls removeClient.
   *  Returns true if the id was connected. */
  kick(id: string): boolean {
    const conn = this.clients.get(id);
    if (!conn) return false;
    avatarLog.info({ id, source: conn.source }, 'avatar renderer kicked (Studio)');
    try {
      conn.close?.();
    } catch (err) {
      avatarLog.warn({ err, id }, 'avatar kick close failed');
    }
    this.clients.delete(id); // drop immediately even if the socket close is async
    if (!this.watched) this.deps.body?.disconnected();
    this.readyClients.delete(id);
    this.bodyClients.delete(id);
    this.ownerLeft(id);
    this.record({ ts: Date.now(), dir: 'in', kind: 'disconnect', source: conn.source });
    this.updateWatch();
    this.publishOutput();
    return true;
  }

  /**
   * Send a command. `say`s are ARBITRATED through the attached AvatarChannel (strict
   * FIFO, one line at a time — the next line dispatches on the prior's `sayDone` or
   * safety timeout); everything else broadcasts immediately. Callers never change.
   */
  send(cmd: AvatarCommand, spoken?: SaySpoken): void {
    if (cmd.cmd === 'task') {
      this.foldTask(cmd.state);
      return;
    }
    if (cmd.cmd === 'silence') {
      this.channel?.cancelSpeech();
      this.onLane = null; // a cut line speaks no more phrases
      this.pendingSay.clear();
      this.noteMouth();
      // A cut line never reaches sayDone. Leave presenting the same way speech ending does.
      if (this.presenting) {
        this.presenting = false;
        this.broadcast({ v: 1, cmd: 'task', state: this.workOn ? 'working' : null });
      }
    }
    if (cmd.cmd === 'say') {
      // CENTRAL speech sanitization — the hub is the single mouth writer, so EVERY say
      // (alerts w/ emoji display-names, CLI replies, thoughts, Studio samples) gets clean
      // SPOKEN text here, one chokepoint, all paths forever. The CAPTION keeps the raw
      // flavor (emoji look fine on screen; TTS narrating their names does not).
      const clean = sanitizeSpoken(cmd.text);
      if (!clean) {
        avatarLog.debug({ text: cmd.text.slice(0, 40) }, 'say dropped — nothing speakable after sanitize');
        this.noteSay('nothing-speakable', cmd.sayId);
        return; // a pure-emoji/markup line must not occupy the say lane
      }
      cmd = { ...cmd, text: clean };
      const sayId = cmd.sayId ?? mintSayId();
      cmd = { ...cmd, sayId };
      if (spoken) this.rememberBirth(sayId, spoken);
      if (this.voiceMode !== 'on') { this.broadcast(cmd); return; }
      this.pendingSay.set(sayId, cmd);
      while (this.pendingSay.size > SAY_BIRTH_MAX) this.pendingSay.delete(this.pendingSay.keys().next().value!);
    }
    if (this.channel && cmd.cmd === 'say') {
      const sayId = cmd.sayId ?? mintSayId();
      if (spoken) this.rememberBirth(sayId, spoken);
      const arbitrated = { ...cmd, sayId };
      this.channel.submit({
        lane: 'say',
        priority: 0, // say lane is FIFO — priority unused
        cmd: arbitrated,
        id: sayId,
        // Safety ceiling only (synthesis up to ~8s + spoken length); the REAL advance
        // signal is the renderer's `sayDone`.
        durationMs: Math.min(60_000, 8_000 + cmd.text.length * 90),
      });
      return;
    }
    this.broadcast(cmd);
  }

  /**
   * working and null are the brain's work flag. presenting covers that flag until the say lane is idle:
   * a working or a null that arrives during the line is remembered and not shown. sayDone (and a silence
   * that cuts the line) shows working again only when the flag is still on.
   */
  private foldTask(state: Extract<AvatarCommand, { cmd: 'task' }>['state']): void {
    if (state === 'working') {
      this.workOn = true;
      if (!this.presenting) this.broadcast({ v: 1, cmd: 'task', state: 'working' });
      return;
    }
    if (state === null) {
      this.workOn = false;
      if (!this.presenting) this.broadcast({ v: 1, cmd: 'task', state: null });
      return;
    }
    if (state === 'presenting') {
      this.presenting = true;
      this.broadcast({ v: 1, cmd: 'task', state: 'presenting' });
      return;
    }
    this.broadcast({ v: 1, cmd: 'task', state });
  }

  /** The spoken line is over and nothing is queued behind it: back to working, or off. */
  private releasePresenting(): void {
    if (!this.presenting || this.channel?.isBusy('say')) return;
    this.presenting = false;
    this.broadcast({ v: 1, cmd: 'task', state: this.workOn ? 'working' : null });
  }

  /** Broadcast a command to every connected renderer. Records it for the trace.
   *  RAW writer — only `send` and the attached AvatarChannel should call this. */
  broadcast(cmd: AvatarCommand): void {
    const intentId = cmd.cmd === 'intent' ? cmd.id : undefined;
    // The channel dispatches each arbitrated line through here exactly once: it is now the line on the lane.
    const audio = cmd.cmd === 'say' && this.voiceMode === 'on' ? this.audioRecipients().map(c => c.id) : [];
    const owner = audio[0];
    if (cmd.cmd === 'say' && this.voiceMode !== 'on') this.publishSilent(cmd);
    else if (cmd.cmd === 'say' && cmd.sayId) {
      this.onLane = { id: cmd.sayId, speech: speechKey(cmd.text), emitted: new Set(), owner, audio };
      this.mouthBusy = true;
      this.noteSay('on-lane', cmd.sayId);
      if (this.clients.size === 0) this.noteSay('nobody-listening', cmd.sayId);
    }
    this.record({
      ts: Date.now(),
      dir: 'out',
      kind: cmd.cmd,
      intentId,
      detail: cmd as unknown as Record<string, unknown>,
    });
    const line = JSON.stringify(cmd);
    for (const c of this.clients.values()) {
      try {
        // OBS chooses its live scene; only the elected id may send receipts.
        c.send(cmd.cmd === 'say' ? JSON.stringify({ ...cmd, audioOwner: audio.includes(c.id) }) : line);
      } catch (err) {
        avatarLog.warn({ err, id: c.id }, 'avatar command send failed');
        if (cmd.cmd === 'say') this.noteSay('send-failed', cmd.sayId);
      }
    }
    avatarLog.debug({ cmd: cmd.cmd, intentId, clients: this.clients.size }, 'avatar command sent');
    if (cmd.cmd === 'say' || cmd.cmd === 'silence') this.publishOutput();
  }

  /** Ingest one telemetry line from a renderer. */
  onTelemetry(raw: string, conn?: RendererConn): void {
    let msg: AvatarTelemetry;
    try {
      msg = JSON.parse(raw) as AvatarTelemetry;
    } catch (err) {
      avatarLog.debug({ err, raw: raw.slice(0, 120) }, 'avatar non-JSON telemetry');
      return;
    }

    const intentId =
      msg.evt === 'intentDone' ? msg.id : msg.evt === 'error' ? msg.id : undefined;
    // The OBS dragon's reports for a watching studio: kept, never in the ring (the state comes up to 4 times a second).
    if (msg.evt === 'studioState' || msg.evt === 'studioReaction' || msg.evt === 'studioLoad') {
      this.keepStudioReport(msg as Record<string, unknown>, raw, conn);
      return;
    }
    // Preview frames are huge base64; latency pings are high-frequency; load steps have their own store — keep them out of the ring.
    if (msg.evt !== 'preview' && msg.evt !== 'latency' && msg.evt !== 'loadStep') {
      this.record({
        ts: Date.now(),
        dir: 'in',
        kind: msg.evt,
        intentId,
        source: conn?.source,
        detail: msg as unknown as Record<string, unknown>,
      });
    }

    switch (msg.evt) {
      case 'ready':
        this.lastReady = msg;
        if (conn && this.clients.get(conn.id) === conn) {
          this.readyClients.add(conn.id);
          this.publishOutput();
        }
        avatarLog.info(
          { model: msg.model, loaded: msg.clipsLoaded?.length ?? 0, missing: msg.clipsMissing ?? [] },
          'avatar renderer ready',
        );
        break;
      case 'state':
        this.lastState = msg;
        break;
      case 'log':
        this.forwardRendererLog(msg.level, msg.msg, conn?.source, msg.ctx);
        // The audio-only desk player draws nothing: it has no body to report.
        if (conn?.source !== 'listen') this.bodyLine(msg.ctx, conn);
        break;
      case 'error':
        avatarLog.warn({ detail: msg.detail, id: msg.id, source: conn?.source }, 'avatar renderer error');
        this.noteSay('renderer-error');
        break;
      case 'intentDone':
        avatarLog.debug({ id: msg.id, source: conn?.source }, 'avatar intent done');
        break;
      case 'preview':
        // forwarded to the Studio elsewhere; not logged
        break;
      case 'latency':
        if (msg.ms >= 0) this.deps.latency?.record(msg.metric, msg.ms);
        break;
      case 'loadStep':
        if (!this.deps.loadSteps?.ingest(msg, RENDERER_LOAD_SOURCES)) avatarLog.debug({ source: conn?.source }, 'avatar load step refused');
        break;
      case 'sayPhrase':
        if (conn && conn.id !== this.onLane?.owner) break;
        this.speakPhrase(msg);
        break;
      case 'sayDone':
        if (conn && conn.id !== this.onLane?.owner) break;
        if (msg.id) this.pendingSay.delete(msg.id);
        // Real playback finished → advance the say FIFO (id-matched: a stale done from a
        // superseded line, or a second renderer echoing the same line, can't advance early).
        if (msg.id === this.onLane?.id) this.onLane = null;
        if (msg.id) this.noteSay('ended', msg.id);
        this.channel?.notifyDone('say', msg.id);
        this.noteMouth();
        this.publishOutput();
        this.releasePresenting();
        break;
    }
  }

  /** One `log` line's `ctx` to the body. A connected renderer is counted on the first registry the body keeps from
   *  it, so the body hears "a renderer joined" once per connection and never on a registry sent again. */
  private bodyLine(ctx: unknown, conn: RendererConn | undefined): void {
    const here = conn !== undefined && this.clients.get(conn.id) === conn;
    const kept = this.deps.body?.ingest(ctx, here && !this.bodyClients.has(conn.id));
    if (kept && here) this.bodyClients.add(conn.id);
  }

  /**
   * One phrase heard (talks E1): ONE `spoken.utterance` per phrase of the line on the lane. A second audio
   * renderer's copy, a superseded line's late report, a phrase the line never contained, a malformed report
   * and a say with no persona all publish nothing. Each leaves one debug line naming why, never the words:
   * the diagnostics ring already holds the report.
   */
  private speakPhrase(msg: EvtSayPhrase): void {
    const drop = (reason: string): void => avatarLog.debug({ id: msg.id, index: msg.index, reason }, 'spoken phrase dropped');
    const lane = this.onLane;
    if (!lane || msg.id !== lane.id) return drop('not-on-lane');
    const birth = this.sayBirth.get(lane.id);
    if (!birth?.personaId) return drop('no-persona');
    if (!Number.isInteger(msg.index) || msg.index < 0) return drop('bad-index');
    if (lane.emitted.has(msg.index)) return drop('repeat');
    const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim() : '';
    if (!text) return drop('no-text');
    if (text.length > SPOKEN_PHRASE_MAX_CHARS) return drop('too-long');
    if (!lane.speech.includes(text)) return drop('not-in-line');
    if (!Number.isFinite(msg.startedAt)) return drop('bad-time');
    if (msg.endedAt !== undefined && !(Number.isFinite(msg.endedAt) && msg.endedAt >= msg.startedAt)) return drop('bad-time');
    lane.emitted.add(msg.index);
    const event: SpokenUtterance = {
      type: SPOKEN_UTTERANCE_TOPIC, personaId: birth.personaId, replyId: lane.id, phraseIndex: msg.index,
      text, startedAt: msg.startedAt, ...(msg.endedAt !== undefined ? { endedAt: msg.endedAt } : {}), source: birth.source,
    };
    this.deps.bus.publish(event);
  }

  private rememberBirth(sayId: string, spoken: SaySpoken): void {
    this.sayBirth.set(sayId, spoken);
    while (this.sayBirth.size > SAY_BIRTH_MAX) this.sayBirth.delete(this.sayBirth.keys().next().value!);
  }

  /** A fault the daemon finds itself (no renderer sent it), e.g. a companion package without its model (NAK-LOAD-001). */
  noteFault(kind: string, detail: Record<string, unknown>): void {
    this.record({ ts: Date.now(), dir: 'in', kind, source: 'daemon', detail });
  }

  diagnostics(limit = DIAG_RING): AvatarDiagEntry[] {
    if (limit >= this.diag.length) return [...this.diag].reverse();
    return this.diag.slice(this.diag.length - limit).reverse();
  }

  snapshot(): {
    connected: boolean;
    audioOwner: Pick<RendererConn, 'id' | 'source'> | null;
    renderers: Array<{ id: string; source: string; since: number }>;
    lastReady: AvatarTelemetry | null;
    lastState: AvatarTelemetry | null;
    latency: Record<string, LatencyStats>;
  } {
    return {
      connected: this.connected,
      audioOwner: this.audioOwner(),
      renderers: [...this.clients.values()].map((c) => ({ id: c.id, source: c.source, since: c.since })),
      lastReady: this.lastReady,
      lastState: this.lastState,
      latency: this.deps.latency?.all() ?? {},
    };
  }

  /** Mirror a renderer's own log line into the daemon log at the right level. */
  private forwardRendererLog(
    level: 'debug' | 'info' | 'warn' | 'error',
    msg: string,
    source: string | undefined,
    ctx: Record<string, unknown> | undefined,
  ): void {
    const bindings = { src: source, ctx };
    // A `say (…): "<spoken text>"` line from an older page keeps its engine and loses its text: the log never holds spoken words.
    const line = `[renderer] ${msg.replace(/^(say \([^)]*\)):\s*["“][\s\S]*$/, '$1: text withheld')}`;
    if (level === 'error') avatarLog.error(bindings, line);
    else if (level === 'warn') avatarLog.warn(bindings, line);
    else if (level === 'debug') avatarLog.debug(bindings, line);
    else avatarLog.info(bindings, line);
  }

  private record(entry: AvatarDiagEntry): void {
    this.diag.push(entry);
    if (this.diag.length > DIAG_RING) this.diag.shift();
    this.deps.bus.publish({ type: 'avatar.diag', entry });
  }
}
