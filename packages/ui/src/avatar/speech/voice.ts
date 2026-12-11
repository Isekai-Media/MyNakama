import type { VoiceEnvelope } from './voiceEnvelope.ts';
import { GaplessQueue } from './gaplessQueue.ts';
import { chunkForSynthesis } from '@nakama/contracts/ttsChunker';
import { VoiceSession, playbackStep } from './voiceSession.ts';
import type { AudioSettings } from '@nakama/contracts/settings';
import { applyChosenOutput, readAudioSettings } from '../../voice/audioDevices.ts';
/** `sayId`: the daemon's say line being spoken; echoed on each synth request so the daemon can name the line's speech. */
export interface VoiceParams { voice?: string; rate?: number; pitch?: number; fx?: string; volume?: number; sayId?: string }
/** One phrase handed to Pocket, reported as its audio starts (talks E1): 0-based order, epoch-ms timing, the end once known. */
export interface SpokenPhrase { index: number; text: string; startedAt: number; endedAt?: number }
export interface SpeakCallbacks { onStart?: () => void; onEnd?: () => void; onBoundary?: (info: { progress: number; phoneme?: string }) => void; onPhrase?: (phrase: SpokenPhrase) => void; /** The line's planned end, epoch ms, once its last chunk is scheduled (the playback clock's). */ onEndsAt?: (endsAt: number) => void }
export interface VoiceProvider { readonly id: string; isAvailable(): boolean; speak(text: string, params: VoiceParams, cb?: SpeakCallbacks): Promise<void>; cancel(): void; dispose?(): void }
/** The Pocket voice a persona with no stored voice speaks in (the default avatar config names none). */
export const DEFAULT_POCKET_VOICE = 'azelma';
/** The stored voice, asked for unchanged. The daemon speaks a voice its library lacks in the fallback sent beside it. */
export function pocketVoiceId(id?: string): string { return id || DEFAULT_POCKET_VOICE; }
export function packetPcm(value: unknown, sequence: number): { pcm: Float32Array; duration: number } {
  const packet = value as { sequence: number; sampleRate: number; pcm: string; duration: number };
  if (!packet || packet.sequence !== sequence || packet.sampleRate !== 24000 || typeof packet.pcm !== 'string') throw new Error('Invalid Pocket packet');
  const bytes = Uint8Array.from(atob(packet.pcm), c => c.charCodeAt(0));
  if (!bytes.length || bytes.length % 4 || bytes.length > 96000 || !Number.isFinite(packet.duration) || Math.abs(packet.duration - bytes.length / 96000) > 1e-6) throw new Error('Invalid Pocket duration');
  const view = new DataView(bytes.buffer), pcm = new Float32Array(bytes.length / 4);
  for (let i = 0; i < pcm.length; i++) { pcm[i] = view.getFloat32(i * 4, true); if (!Number.isFinite(pcm[i])) throw new Error('Invalid Pocket samples'); }
  return { pcm, duration: packet.duration };
}
/** The gapless queue's schedule, mirrored in epoch ms: back to back, a late chunk starts now, time scaled by the clamped rate. */
export class PlaybackClock {
  private end = 0;
  private readonly rate: number;
  constructor(rate = 1) { this.rate = Math.min(2, Math.max(0.5, rate || 1)); }
  /** Schedule a chunk of `durationSec`; returns the epoch ms it starts playing. */
  schedule(durationSec: number, nowMs: number): number {
    const start = Math.max(nowMs, this.end);
    this.end = start + (durationSec * 1000) / this.rate;
    return start;
  }
  get endsAt(): number { return this.end; }
}
/** A phrase on its way to the speakers: packets scheduled so far, the total once synthesized, when it starts and ends. */
interface PhraseTrack { index: number; text: string; startedAt?: number; lastEnd: number; scheduled: number; parts?: number }
/** Pocket is the only mouth. Failed requests never simulate heard speech. */
export class PocketVoiceProvider implements VoiceProvider {
  readonly id = 'pocket-tts';
  private session = new VoiceSession();
  private ctx: AudioContext | null = null;
  private queue: GaplessQueue | null = null;
  private generation = 0;
  private inFlight = false;
  /** Phrase reports waiting for their audio to start; a cancel drops them (an unheard phrase is never reported). */
  private readonly phraseTimers = new Set<ReturnType<typeof setTimeout>>();
  /** `audio`: where the chosen speakers come from (the daemon's settings by default; OBS's source never re-sinks). */
  constructor(private opts: { defaultVoice?: string; envelope?: VoiceEnvelope | null; audio?: () => Promise<AudioSettings> } = {}) {}
  isAvailable(): boolean { return typeof AudioContext !== 'undefined'; }
  async load(): Promise<boolean> { await this.session.request('warm', { kind: 'pocket' }); return true; }
  async speak(text: string, params: VoiceParams, cb?: SpeakCallbacks): Promise<void> {
    this.cancel();
    const generation = this.generation;
    if (!text.trim()) return;
    this.inFlight = true;
    const started = Date.now(), run = crypto.randomUUID();
    const ctx = this.ctx ??= new AudioContext();
    // The chosen speakers, read again for every line so a change in the settings reaches the next one.
    await applyChosenOutput(ctx as AudioContext & { setSinkId?(id: string): Promise<void> }, this.opts.audio ?? readAudioSettings);
    if (generation !== this.generation) return; // a cancel or a newer line took over while the sink was set
    try { await ctx.resume(); } catch (error) { if (generation === this.generation) this.inFlight = false; throw error; }
    if (generation !== this.generation) return;
    let done!: () => void;
    const ended = new Promise<void>(resolve => { done = resolve; });
    const queue = new GaplessQueue(ctx, {
      onStart: () => { playbackStep(run, 'tts.firstPlayback', started); cb?.onStart?.(); },
      onEnd: () => { done(); cb?.onEnd?.(); },
    }, params.rate ?? 1, params.fx, params.volume ?? 1, this.opts.envelope);
    this.queue = queue;
    const clock = new PlaybackClock(params.rate ?? 1);
    /** Queue one chunk, and report its phrase when the phrase's first chunk starts playing. */
    const play = (pcm: Float32Array, track: PhraseTrack) => {
      queue.push(pcm, 24000);
      const start = clock.schedule(pcm.length / 24000, Date.now());
      track.lastEnd = clock.endsAt; track.scheduled++;
      if (track.startedAt !== undefined) return;
      track.startedAt = start;
      if (!cb?.onPhrase || !track.text) return;
      const timer = setTimeout(() => {
        this.phraseTimers.delete(timer);
        if (generation !== this.generation) return;
        const whole = track.parts !== undefined && track.scheduled === track.parts;
        cb.onPhrase!({ index: track.index, text: track.text, startedAt: start, ...(whole ? { endedAt: track.lastEnd } : {}) });
      }, Math.max(0, start - Date.now()));
      this.phraseTimers.add(timer);
    };
    let lead: { pcm: Float32Array; track: PhraseTrack }[] = [], leadSamples = 0, playing = false;
    let leadTimer: ReturnType<typeof setTimeout> | undefined;
    const flushLead = () => {
      clearTimeout(leadTimer); playing = true;
      for (const { pcm, track } of lead) play(pcm, track);
      lead = [];
    };
    try {
      const phrases = chunkForSynthesis(text, { maxChars: 600 }).flatMap(part => part.match(/[\s\S]{1,700}/g) || []);
      for (const [index, phrase] of phrases.entries()) {
        if (generation !== this.generation) return;
        const track: PhraseTrack = { index, text: phrase.replace(/\s+/g, ' ').trim(), lastEnd: 0, scheduled: 0 };
        let sequence = 0, duration = 0;
        const result = await this.session.request<{ parts: number; duration: number }>('synth', {
          text: phrase, voice: pocketVoiceId(params.voice || this.opts.defaultVoice), fallback: DEFAULT_POCKET_VOICE,
          ...(typeof params.sayId === 'string' && params.sayId ? { sayId: params.sayId } : {}),
        }, value => {
          if (generation !== this.generation) return;
          const decoded = packetPcm(value, sequence++); duration += decoded.duration;
          if (playing) play(decoded.pcm, track);
          else {
            lead.push({ pcm: decoded.pcm, track }); leadSamples += decoded.pcm.length;
            leadTimer ??= setTimeout(flushLead, 200);
            if (leadSamples >= 24000 * 0.32) flushLead();
          }
        });
        if (!sequence || result.parts !== sequence || !Number.isFinite(result.duration) || Math.abs(result.duration - duration) > 1e-6) throw new Error('Incomplete Pocket phrase');
        track.parts = sequence;
      }
      if (generation !== this.generation) return;
      playbackStep(run, 'tts.lineSynthesized', started);
      flushLead(); if (clock.endsAt > 0) cb?.onEndsAt?.(clock.endsAt); queue.finish(); await ended;
      if (generation === this.generation) playbackStep(run, 'tts.playbackEnd', started);
    } catch (error) { queue.cancel(); this.dropPhraseReports(); throw error; }
    finally { clearTimeout(leadTimer); if (this.queue === queue) this.queue = null; if (generation === this.generation) this.inFlight = false; }
  }
  private dropPhraseReports(): void { for (const t of this.phraseTimers) clearTimeout(t); this.phraseTimers.clear(); }
  cancel(): void { this.generation++; this.dropPhraseReports(); this.queue?.cancel(); this.queue = null; if (this.inFlight) this.session.close(); this.inFlight = false; }
  dispose(): void { this.cancel(); this.session.close(); void this.ctx?.close(); this.ctx = null; }
}
export function createVoiceProvider(_cfg?: { provider?: string; packUrl?: string }): VoiceProvider { return new PocketVoiceProvider(); }
export async function resolveVoiceProvider(cfg?: { provider?: string; defaultVoice?: string; envelope?: VoiceEnvelope | null }): Promise<VoiceProvider> {
  const provider = new PocketVoiceProvider(cfg);
  try { await provider.load(); return provider; } catch (error) { provider.dispose(); throw error; }
}
