import { randomUUID } from 'node:crypto';
import { voiceLibraryFault, VoiceLibraryUnavailable, type LibraryFaultPoint, type PublishedVoiceLibrary, type VoiceLibraryCause } from './library.js';
import { VoiceWorker, WORKER_TIMED_OUT, type WorkerTransport } from './worker.js';
import type { DevEventCode } from '@nakama/contracts/devEvents';
import type { SayTraces } from '../diagnostics/devEvents/voiceOut.js';
import type { EvtLoadStep } from '../avatar/types.js';
import { runId, stepTimer } from '../diagnostics/stepTimer.js';
import type { VoiceMode } from './controlState.js';
import { catalogVoice, shippableVoices, spokenVoice } from './choice.js';
import { readVoiceAssets } from './install/assets.js';
import { VoiceInstaller } from './install/installer.js';
import { VOICE_NOT_INSTALLED_ACTION, type VoiceInstallSnapshot } from '@nakama/contracts/voice';

import { logger } from '../core/logger.js';
import { mintTrace, type DevEventSink } from '../diagnostics/devEvents/hub.js';
import type { VoiceInTraces } from '../diagnostics/devEvents/voiceInTraces.js';

/** Where in a scheduled request an error was thrown: the library read, the engine's worker, the service, or a close. */
type Stage = 'library' | 'worker' | 'service' | 'closed';
const stages = new WeakMap<object, Stage>();
const tagStage = (error: unknown, stage: Stage): void => { if (error && typeof error === 'object' && !stages.has(error)) stages.set(error, stage); };
/** A failure the service names at its throw site (the registry failure point it is), read by `voiceFailureCodes`. */
const named = new WeakMap<object, DevEventCode>();
const nameError = (error: Error, code: DevEventCode): Error => { named.set(error, code); return error; };
const LIBRARY_CODES: Record<LibraryFaultPoint, DevEventCode> = {
  'not-published': 'LIBRARY_NOT_PUBLISHED', integrity: 'LIBRARY_INTEGRITY', 'engines-not-ready': 'LIBRARY_ENGINES_NOT_READY',
  'contract-version': 'LIBRARY_CONTRACT_VERSION', 'worker-metadata': 'LIBRARY_WORKER_METADATA',
};
const timedOut = (error: unknown): boolean => error instanceof Error && error.message.endsWith(WORKER_TIMED_OUT);
/**
 * The dev-event codes of a failed voice request, by where it failed and, where the throw site names one, which
 * registry failure point it is. Hearing keeps its node-level code beside the pointed one (`NEMOTRON_FAILED`,
 * `VOICE_LIBRARY_UNAVAILABLE`, `VOICE_REQUEST_REFUSED`); a close is no failure ([]). Speech's own refusals (muted,
 * a phrase out of bounds) are not failures of the pipeline: [].
 */
export function voiceFailureCodes(error: unknown, kind: Kind): DevEventCode[] {
  const stage = error && typeof error === 'object' ? stages.get(error) : undefined;
  if (stage === 'closed') return [];
  const pointed = error && typeof error === 'object' ? named.get(error) : undefined;
  if (error instanceof VoiceLibraryUnavailable && !pointed) {
    return [...(error.point ? [LIBRARY_CODES[error.point]] : []), 'VOICE_LIBRARY_UNAVAILABLE'];
  }
  if (kind === 'pocket') {
    if (pointed) return [pointed];
    if (stage === 'worker') return [timedOut(error) ? 'POCKET_LOAD_SLOW' : 'POCKET_FAILED'];
    return [];
  }
  if (pointed) return [pointed, stage === 'worker' ? 'NEMOTRON_FAILED' : 'VOICE_REQUEST_REFUSED'];
  if (stage === 'worker') return [timedOut(error) ? 'NEMOTRON_LOAD_SLOW' : 'NEMOTRON_RESTARTED', 'NEMOTRON_FAILED'];
  return ['VOICE_REQUEST_REFUSED'];
}

/** Log-side detail only: the screen gets the contract's plain wording through `voiceLibraryFault`. */
const NO_POCKET_VOICES = `The voice engine has no Pocket voices; use ${VOICE_NOT_INSTALLED_ACTION} to reinstall it`;
/** How many distinct wanted/spoken pairs the missing-voice warning is logged for in one service's life. */
export const MISSING_VOICE_LOG_PAIRS = 64;
/** How much of a wanted voice id (it comes off the socket) the warning's field keeps. */
export const MISSING_VOICE_ID_LOG_CHARS = 80;

interface AudioPacket { pcm: string; sequence: number; sampleRate: number; duration: number }
export function validatePacket(value: unknown, sequence: number): AudioPacket {
  const packet = value as AudioPacket;
  if (!packet || typeof packet.pcm !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(packet.pcm)) throw nameError(new Error('Invalid Pocket PCM'), 'POCKET_BAD_AUDIO');
  const bytes = Buffer.from(packet.pcm, 'base64');
  if (packet.sequence !== sequence || packet.sampleRate !== 24000 || !bytes.length || bytes.length % 4 ||
      bytes.length > 96000 || !Number.isFinite(packet.duration) || Math.abs(packet.duration - bytes.length / 96000) > 1e-6) throw nameError(new Error('Invalid or out-of-order Pocket packet'), 'POCKET_BAD_AUDIO');
  for (let i = 0; i < bytes.length; i += 4) if (!Number.isFinite(bytes.readFloatLE(i))) throw nameError(new Error('Non-finite Pocket PCM'), 'POCKET_BAD_AUDIO');
  return packet;
}
/** The recurring speech latencies (ruling V-T): percentiles on the daemon's shared LatencyTracker, never LT1 load runs. */
const VOICE_LATENCY_METRICS = ['tts.firstPcm', 'tts.fullSynthesis', 'tts.firstPlayback', 'tts.lineSynthesized', 'tts.playbackEnd', 'asr.recognition'] as const;
type VoiceLatencyMetric = (typeof VOICE_LATENCY_METRICS)[number];
/** The three the page times and posts to /api/voice/timing; the daemon times the other three itself. */
export const PAGE_LATENCY_METRICS: readonly VoiceLatencyMetric[] = ['tts.firstPlayback', 'tts.lineSynthesized', 'tts.playbackEnd'];
interface VoiceTelemetry {
  /** LT1: a worker's cold start, `voice.<kind>.load` under `daemon`, in its own run per spawn. */
  loadStep?: (step: EvtLoadStep) => void;
  /** The daemon's shared LatencyTracker (the hub's instance). */
  latency?: { record(metric: string, ms: number): void };
  /** Dev events for the voice-chat path (the dev flag only): the sink, the voice-in trace join, and the reply lines'
   *  traces (`says`, for speech). Absent = none. */
  voiceIn?: { sink: DevEventSink; traces: VoiceInTraces; says?: SayTraces };
}
const isVoiceMetric = (metric: string): metric is VoiceLatencyMetric => (VOICE_LATENCY_METRICS as readonly string[]).includes(metric);
type Kind = 'pocket' | 'nemotron';
type Factory = (kind: Kind, assets: PublishedVoiceLibrary) => WorkerTransport;
/** One worker per engine, serial synthesis/recognition, session-owned cancellation. */
export class VoiceService {
  private workers: Partial<Record<Kind, WorkerTransport>> = {};
  private queues: Record<Kind, Promise<unknown>> = { pocket: Promise.resolve(), nemotron: Promise.resolve() };
  private counts: Record<Kind, number> = { pocket: 0, nemotron: 0 };
  private active: Partial<Record<Kind, string>> = {};
  private sessions = new Map<string, AbortController>();
  private retired = new Set<string>();
  private thoughts = new Map<string, string>();
  private closing = false;
  private mode: VoiceMode = 'on';
  private modeQueue: Promise<void> = Promise.resolve();
  private pocketEpoch = 0;
  private offListeners = new Set<() => void>();
  /** The wanted/spoken pairs already warned about (see `warnMissingVoice`). */
  private missingWarned = new Set<string>();
  /** The one-button install into Nakama's own folder, owned here so no wiring file changes. */
  readonly installer: VoiceInstaller;
  /**
   * `discover` defaults to Nakama's own voice folder, falling back to the Voice Library only while that folder holds no
   * install (install/assets.ts). Once an install finishes, workers started from the library are retired, so the next
   * request runs on Nakama's own stack.
   */
  constructor(private discover: () => Promise<PublishedVoiceLibrary> = () => readVoiceAssets(), private factory: Factory = (kind, assets) =>
    new VoiceWorker(assets.workers, assets[kind], kind === 'pocket' ? 'pocket.py' : 'asr-sherpa.py'), private telemetry: VoiceTelemetry = {},
  installer?: VoiceInstaller) {
    this.installer = installer ?? new VoiceInstaller({
      libraryUsable: () => this.discover().then(() => true, () => false),
      onInstalled: () => { void this.retireWorkers(); },
    });
  }
  /** The "voice is installed" fact the UI asks, with the install's progress and the first run's size question. */
  installSnapshot(): Promise<VoiceInstallSnapshot> { return this.installer.snapshot(); }
  /** Start (or retry, or join) the install; it runs beside the app and never throws: a failure is in the snapshot. */
  installVoice(): Promise<void> { return this.installer.start(); }
  /** Stop every running worker so the next request spawns from the assets discovered then. Sessions stay open. */
  private async retireWorkers(): Promise<void> {
    await Promise.all((['pocket', 'nemotron'] as const).map(kind => {
      const retire = this.queues[kind].catch(() => {}).then(async () => {
        const worker = this.workers[kind];
        delete this.workers[kind];
        if (kind === 'nemotron') { for (const thought of this.thoughts.keys()) this.retired.add(thought); this.thoughts.clear(); }
        await worker?.stop();
      });
      this.queues[kind] = retire;
      return retire;
    }));
  }
  /** One speech latency sample onto the shared tracker, under the closed metric list; false when refused. */
  recordLatency(metric: string, ms: number): boolean {
    if (!isVoiceMetric(metric) || !Number.isFinite(ms) || ms < 0) return false;
    console.info(`[voice] ${metric} ${Math.round(ms)} ms`); // human-readable only; the tracker is the store
    this.telemetry.latency?.record(metric, ms);
    return true;
  }
  private since(metric: VoiceLatencyMetric, startEpochMs: number): void { this.recordLatency(metric, Date.now() - startEpochMs); }
  /** The library's Pocket voices for the panel: custom profiles flagged, never their reference path. */
  /**
   * Why the Voice Library can't be used (missing, or found but couldn't load), or null when it is found and verified.
   * The same discovery every request uses; nothing starts.
   */
  libraryCause(): Promise<VoiceLibraryCause | null> {
    return this.discover().then(() => null, (error: unknown) => voiceLibraryFault(error).reason);
  }
  async catalog() { const assets = await this.discover(); return { sourceCommit: assets.sourceCommit, voices: shippableVoices(assets.voices).map(catalogVoice) }; }
  onOff(listener: () => void): () => void { this.offListeners.add(listener); return () => { this.offListeners.delete(listener); }; }
  get currentMode(): VoiceMode { return this.mode; }
  setMode(mode: VoiceMode): Promise<void> {
    const change = this.modeQueue.catch(() => {}).then(async () => {
      if (this.closing && mode !== 'off') throw new Error('Voice service closed');
      this.mode = mode;
      if (mode === 'on') return;
      this.pocketEpoch++;
      if (mode === 'off') {
        for (const listener of this.offListeners) listener();
        for (const session of this.sessions.values()) session.abort();
        this.sessions.clear();
        await Promise.allSettled(Object.values(this.queues));
        await this.releaseWorkers();
        this.thoughts.clear(); this.retired.clear();
      } else {
        // Cancel only active TTS. Recognition may continue while the companion is muted.
        if (this.active.pocket) await this.workers.pocket?.stop();
        await this.queues.pocket.catch(() => {});
      }
    });
    this.modeQueue = change;
    return change;
  }
  /** Dev events only: a voice-route failure the route notices (voice off, a slow client, a bad request, mic events), under a fresh trace. */
  devNote(code: DevEventCode): void { this.telemetry.voiceIn?.sink.emit(code, mintTrace()); }
  open(): string { if (this.closing) throw new Error('Voice service closed'); if (this.mode === 'off') throw new Error('Voice is off'); const id = randomUUID(); this.sessions.set(id, new AbortController()); return id; }
  private admit(kind: Kind, epoch: number): void {
    if (this.mode === 'off' || (kind === 'pocket' && (this.mode === 'muted' || epoch !== this.pocketEpoch))) throw new Error(`Voice is ${this.mode}`);
  }
  private schedule<T>(kind: Kind, owner: string, work: (worker: WorkerTransport, assets: PublishedVoiceLibrary) => Promise<T>, validate?: (assets: PublishedVoiceLibrary) => void): Promise<T> {
    if (this.mode === 'off' || (kind === 'pocket' && this.mode === 'muted')) return Promise.reject(new Error(`Voice is ${this.mode}`));
    const session = this.sessions.get(owner);
    if (!session || this.closing) return Promise.reject(new Error('Voice session unavailable or queue full'));
    if (this.counts[kind] >= 16) return Promise.reject(nameError(new Error('Voice session unavailable or queue full'), 'VOICE_QUEUE_FULL'));
    this.counts[kind]++;
    const epoch = this.pocketEpoch;
    const operation = this.queues[kind].catch(() => {}).then(async () => {
      if (session.signal.aborted) throw new Error('Voice session closed');
      this.admit(kind, epoch);
      this.active[kind] = owner;
      let worker: WorkerTransport | undefined;
      const abort = () => { void worker?.stop().catch(() => {}); };
      session.signal.addEventListener('abort', abort, { once: true });
      let stage: Stage = 'library';
      try {
        const assets = await this.discover();
        stage = 'service';
        if (session.signal.aborted) throw new Error('Voice session closed');
        this.admit(kind, epoch);
        validate?.(assets);
        worker = this.workers[kind];
        if (!worker) {
          const spawned = Date.now(), fresh = this.factory(kind, assets);
          worker = fresh; this.workers[kind] = fresh;
          stage = 'worker';
          // LT1: the cold worker start is a real load step, one run per spawn; a load that throws records nothing.
          await stepTimer(this.telemetry.loadStep ?? (() => {}), 'daemon', `${runId('daemon', spawned)}.voice.${kind}`)
            .time(`voice.${kind}.load`, () => fresh.request('load'));
          stage = 'service';
        }
        if (session.signal.aborted) throw new Error('Voice session closed');
        this.admit(kind, epoch);
        stage = 'worker';
        return await work(worker, assets);
      } catch (error) {
        tagStage(error, session.signal.aborted ? 'closed' : stage);
        if (worker) {
          await worker.stop();
          delete this.workers[kind];
          if (kind === 'nemotron') { for (const thought of this.thoughts.keys()) this.retired.add(thought); this.thoughts.clear(); }
        }
        throw error;
      } finally { session.signal.removeEventListener('abort', abort); delete this.active[kind]; }
    }).finally(() => { this.counts[kind]--; });
    this.queues[kind] = operation;
    return operation;
  }
  warm(owner: string, kind: Kind) { return this.schedule(kind, owner, async () => ({ ready: true })); }
  /**
   * One line per wanted/spoken pair for the service's life: a long conversation in a missing voice is one
   * warning, not one per phrase. The ids are fields, never part of the message (the wanted id comes off the
   * socket), the wanted id is cut to a fixed length, and past the cap of distinct pairs nothing more is logged.
   */
  private warnMissingVoice(wanted: string, spokenWith: string): void {
    const fields = { wanted: wanted.slice(0, MISSING_VOICE_ID_LOG_CHARS), spokenWith };
    const pair = JSON.stringify(fields);
    if (this.missingWarned.has(pair) || this.missingWarned.size >= MISSING_VOICE_LOG_PAIRS) return;
    this.missingWarned.add(pair);
    logger.warn(fields, 'voice: the wanted voice is not in the Voice Library; speaking with the fallback');
  }
  /**
   * Speak one phrase in `voice`. A voice the library no longer has is never silence: the line is spoken in
   * `fallback` (else the first stock voice), and the result's `missing` names the voice that was wanted.
   * `sayId` is the say line the page is speaking (its own echo of the say command's id); only dev events read it.
   */
  synth(owner: string, text: string, voice: string, emit: (packet: AudioPacket) => void, fallback?: string, sayId?: unknown) {
    return this.devSpoke(this.speak(owner, text, voice, emit, fallback), sayId);
  }
  /**
   * Speech dev events (the dev flag only). A phrase of a traced reply line that streamed lights the engine, and one
   * spoken in the fallback voice lights the missing voice, under that line's own trace: the trace is read from the
   * request's say id when the request starts, so a lane that moves on meanwhile never lends its trace, and a request
   * with no say id (a voice preview) takes none. A failure lights its point under the line's trace, or a fresh one.
   * No text in an event.
   */
  private devSpoke<T extends { missing?: string }>(spoken: Promise<T>, sayId: unknown): Promise<T> {
    const dev = this.telemetry.voiceIn;
    if (!dev) return spoken;
    const trace = typeof sayId === 'string' ? dev.says?.trace(sayId) : undefined;
    return spoken.then(result => {
      if (trace) dev.sink.emit('POCKET_SPOKE', trace);
      if (result.missing !== undefined) dev.sink.emit('VOICE_FALLBACK', trace ?? mintTrace());
      return result;
    }, (error: unknown) => {
      const codes = voiceFailureCodes(error, 'pocket');
      if (codes.length) { const failed = trace ?? mintTrace(); for (const code of codes) dev.sink.emit(code, failed); }
      throw error;
    });
  }
  private speak(owner: string, text: string, voice: string, emit: (packet: AudioPacket) => void, fallback?: string) {
    if (typeof text !== 'string' || !text.trim() || text.length > 700) return Promise.reject(new Error('Pocket phrases must contain 1-700 characters'));
    const started = Date.now();
    const wanted = typeof voice === 'string' ? voice : undefined;
    /** The library voice this line is spoken in; an empty library is the only refusal. */
    const choose = (assets: PublishedVoiceLibrary) => {
      const choice = spokenVoice(shippableVoices(assets.voices).map(catalogVoice), wanted, typeof fallback === 'string' ? fallback : undefined);
      if (!choice) throw nameError(voiceLibraryFault(new Error(NO_POCKET_VOICES)), 'POCKET_NO_VOICES');
      return { selected: assets.voices.find(item => item.id === choice.voice.id)!, missing: choice.missing };
    };
    return this.schedule('pocket', owner, async (worker, assets) => {
      const { selected, missing } = choose(assets);
      if (missing) this.warnMissingVoice(wanted ?? '', selected.id);
      let parts = 0, duration = 0;
      const result = await worker.request('synth', { text, voice: selected.id, reference: selected.reference, stream: true }, value => {
        if (this.mode !== 'on') return;
        const packet = validatePacket(value, parts);
        if (!parts) this.since('tts.firstPcm', started);
        parts++; duration += packet.duration; emit(packet);
      }) as { streamed?: boolean; cancelled?: boolean; parts?: number; duration?: number };
      if (!result.streamed || result.cancelled || !parts || parts !== result.parts || !Number.isFinite(result.duration) || Math.abs(duration - result.duration!) > 1e-6) throw nameError(new Error('Incomplete Pocket stream'), 'POCKET_BAD_AUDIO');
      this.since('tts.fullSynthesis', started);
      return { parts, duration, voice: selected.id, ...(missing ? { missing: wanted } : {}) };
    }, assets => { choose(assets); });
  }
  transcribe(owner: string, streamId: string, pcm: string, final: boolean): Promise<{ text: string; asrMs: number; trace?: string }> {
    return this.devHeard(this.hear(owner, streamId, pcm, final), final);
  }
  /**
   * Voice-in dev events (the dev flag only). A final sentence mints the turn's trace and lights the library, the
   * hearing worker and this service; a final's failure lights the step it failed at, under a trace of its own. A
   * partial (through or failed) and a close emit nothing. The text only feeds the trace join; it never reaches an event.
   * A final's result carries its `trace` back to the page, which echoes it in the converse POST (the exact join). With
   * the flag off the result is the worker's, untouched: no trace, no cost.
   */
  private devHeard<T extends { text: string }>(heard: Promise<T>, final: boolean): Promise<T & { trace?: string }> {
    const dev = this.telemetry.voiceIn;
    if (!dev) return heard;
    return heard.then(result => {
      if (final) {
        const trace = dev.traces.heard(result.text);
        for (const code of ['VOICE_LIBRARY_READ', 'NEMOTRON_HEARD', 'VOICE_SENTENCE_HEARD'] as const) dev.sink.emit(code, trace);
        return { ...result, trace };
      }
      return result;
    }, (error: unknown) => {
      // Only a final's failure is an event: while the worker is down every partial of a live mic fails too.
      const codes = final ? voiceFailureCodes(error, 'nemotron') : [];
      if (codes.length) { const trace = mintTrace(); for (const code of codes) dev.sink.emit(code, trace); }
      throw error;
    });
  }
  private hear(owner: string, streamId: string, pcm: string, final: boolean): Promise<{ text: string; asrMs: number }> {
    if (!/^[a-zA-Z0-9-]{1,40}$/.test(streamId) || typeof pcm !== 'string' || pcm.length > 1_300_000) return Promise.reject(new Error('Invalid recognition request'));
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(pcm)) return Promise.reject(new Error('Invalid recognition encoding'));
    const bytes = Buffer.from(pcm, 'base64');
    if (bytes.length % 4 || bytes.length > 16000 * 4 * 10 || (!bytes.length && !final)) return Promise.reject(new Error('Invalid recognition audio'));
    for (let i = 0; i < bytes.length; i += 4) if (!Number.isFinite(bytes.readFloatLE(i))) return Promise.reject(new Error('Invalid recognition samples'));
    const thought = `${owner.slice(0, 36)}-${streamId}`, started = Date.now();
    return this.schedule('nemotron', owner, async worker => {
      this.thoughts.set(thought, owner);
      const result = await worker.request('transcribe', { streamId: thought, pcm, final }) as { text: string; asrMs: number };
      if (typeof result.text !== 'string' || !Number.isFinite(result.asrMs)) throw nameError(new Error('Invalid Nemotron result'), 'NEMOTRON_BAD_RESULT');
      if (final) { this.thoughts.delete(thought); this.retired.add(thought); }
      this.since('asr.recognition', started);
      return result;
    }, () => {
      if (this.retired.has(thought)) throw new Error('Recognition thought is retired; start a new thought');
      if (this.retired.size >= 4096) throw nameError(new Error('Recognition session limit reached; reconnect the microphone'), 'VOICE_SESSION_LIMIT');
      if (!this.thoughts.has(thought) && this.thoughts.size >= 2) throw new Error('Too many active recognition thoughts');
    });
  }
  async close(owner: string): Promise<void> {
    this.sessions.get(owner)?.abort(); this.sessions.delete(owner);
    // An idle owner's partial thought still occupies a native recognizer stream.
    // Seal it on the recognition queue without returning a transcript to a closed client.
    const cleanup = this.queues.nemotron.catch(() => {}).then(async () => {
      for (const [id, session] of this.thoughts) if (session === owner) {
        const worker = this.workers.nemotron;
        try { await worker?.request('transcribe', { streamId: id, pcm: '', final: true }); }
        catch {
          await worker?.stop(); delete this.workers.nemotron;
          for (const thought of this.thoughts.keys()) this.retired.add(thought);
          this.thoughts.clear();
        }
        this.thoughts.delete(id);
      }
      for (const id of this.retired) if (id.startsWith(owner + '-')) this.retired.delete(id);
    });
    this.queues.nemotron = cleanup;
    await cleanup;
    if (!this.sessions.size) {
      await Promise.allSettled(Object.values(this.queues));
      if (!this.sessions.size) await this.releaseWorkers();
    }
  }
  async stop(): Promise<void> {
    this.closing = true;
    await this.setMode('off');
  }
  private async releaseWorkers() {
    // Retirement joins each engine's queue, so a newly connected client cannot
    // spawn a replacement until the previous process has actually exited.
    await Promise.all((['pocket', 'nemotron'] as const).map(kind => {
      const release = this.queues[kind].catch(() => {}).then(async () => {
        if (this.sessions.size && !this.closing) return;
        const worker = this.workers[kind];
        await worker?.stop();
        delete this.workers[kind];
      });
      this.queues[kind] = release;
      return release;
    }));
  }
}
