/**
 * Speech: the control states of the mic and the voice output, the mic's log vocabulary, and the spoken-utterance event.
 */
import type { SaySpoken } from './avatar.js';

/**
 * The wanted voice when the library has it. Otherwise the named fallback, else the first stock voice,
 * else any voice, with `missing` true when a wanted voice was not found. Undefined only for an empty library.
 */
export function spokenVoice<T extends { id: string; custom?: boolean }>(
  voices: readonly T[], wanted: string | undefined, fallback: string | undefined,
): { voice: T; missing: boolean } | undefined {
  const exact = wanted ? voices.find((v) => v.id === wanted) : undefined;
  if (exact) return { voice: exact, missing: false };
  const substitute = voices.find((v) => v.id === fallback) ?? voices.find((v) => !v.custom) ?? voices[0];
  return substitute && { voice: substitute, missing: !!wanted };
}

/**
 * The streamer's words for a Voice Library the daemon cannot use, keyed by cause: Settings › Voice's line and every voice
 * error the daemon hands a screen. One phrasing, here only; the daemon logs the diagnostic detail and never sends it.
 */
export const VOICE_LIBRARY_MISSING =
  'Your companion talks through its speech bubble for now: a spoken voice needs the Voice Library on this computer.';
export const VOICE_LIBRARY_BROKEN =
  "Your companion talks through its speech bubble for now: the Voice Library was found on this computer but couldn't load, so set it up again for a spoken voice.";
/** Why the library cannot be used: not on this computer, or found but it couldn't load. The daemon decides; nothing guesses. */
const VOICE_LIBRARY_CAUSES = ['missing', 'broken'] as const;
export type VoiceLibraryCause = typeof VOICE_LIBRARY_CAUSES[number];
export const isVoiceLibraryCause = (raw: unknown): raw is VoiceLibraryCause => VOICE_LIBRARY_CAUSES.includes(raw as VoiceLibraryCause);
/** The one line per cause, read by the daemon's errors and Settings › Voice alike. */
export const VOICE_LIBRARY_LINES: Readonly<Record<VoiceLibraryCause, string>> = { missing: VOICE_LIBRARY_MISSING, broken: VOICE_LIBRARY_BROKEN };

/** Shared wire contract; no runtime dependencies, also read by the panel. */
export const VOICE_OUTPUTS = ['here', 'obs', 'both'] as const;
export type VoiceOutput = typeof VOICE_OUTPUTS[number];
export const VOICE_OUTPUT_ROUTE = '/api/voice/output';
export const VOICE_OUTPUT_EVENTS = '/ws/voice-output';
export const VOICE_OUTPUT_HELP = 'Through OBS: for a stream that captures game audio only. Here: OBS captures it with your desktop audio.';
export const isVoiceOutput = (value: unknown): value is VoiceOutput => VOICE_OUTPUTS.includes(value as VoiceOutput);
export interface AudioRecipient { id: string; source: string }
export interface VoiceOutputSnapshot {
  choice: VoiceOutput;
  owner: AudioRecipient | null;
  recipients: AudioRecipient[];
  fallback: boolean;
}

export const VOICE_MODES = ['on', 'muted', 'off'] as const;
export type VoiceMode = typeof VOICE_MODES[number];
export const isVoiceMode = (raw: unknown): raw is VoiceMode => VOICE_MODES.includes(raw as VoiceMode);
export const VOICE_CONTROL_ROUTE = '/api/voice/control';
export const VOICE_CONTROL_EVENTS = '/ws/voice-control';
export const SILENT_REPLIES_MAX = 20;
export const SILENT_REPLY_MAX_CHARS = 16_000;
/** Text delivered while quiet, deliberately not a claim that audio was heard. */
export interface SilentReply {
  personaId: string;
  replyId: string;
  source: SaySpoken['source'];
  text: string;
  at: number;
}
export interface VoiceControlSnapshot {
  mode: VoiceMode;
  changing: boolean;
  error: string | null;
  replies: readonly SilentReply[];
  /**
   * The Voice Library was found and its contract verified (the daemon's one source; the UI never guesses). False: the
   * companion speaks through its bubble only, on text timing, whatever `mode` says, and Settings points to the setup.
   */
  library: boolean;
  /** Why, present exactly when `library` is false: from the same discovery that fills `library`. */
  cause?: VoiceLibraryCause;
}

/**
 * The mic's session-log events: each is ONE daemon log line,
 * `logger.info({ evt, why, persona?, session?, ms? }, MIC_SENTENCE[evt])`. The mic lives in the page, so the page
 * posts them to MIC_EVENT_ROUTE. No imports: the UI reads this same vocabulary.
 */
export const MIC_EVENT_ROUTE = '/api/voice/event';
export const MIC_EVENTS = ['mic.opened', 'mic.closed', 'speech.lost', 'speech.back'] as const;
export type MicEvent = (typeof MIC_EVENTS)[number];
/** Why a mic closed, why the speech companion (the desk's audio player) was lost, or why either came back. */
export const MIC_WHY = [
  // mic.opened / mic.closed
  'streamer', 'unmount', 'speech-lost', 'voice-off', 'voice-error', 'persona', 'held', 'status', 'stuck', 'stt', 'audition',
  // speech.lost: the player's own failure
  'timeout', 'socket', 'invalid', 'playback', 'audio', 'suspended', 'closed',
  // speech.back
  'returned',
] as const;
export type MicWhy = (typeof MIC_WHY)[number];
export interface MicEventLine { evt: MicEvent; why: MicWhy; persona?: string; ms?: number }

/**
 * The mic's wanted state: ONE bit the daemon holds for this launch (never saved), so the tray can
 * turn the mic on and off while the main window sits hidden. The page owns the mic itself: it obeys every change it
 * did not make, and PUTs its own (its Talk button, or a close of its own such as the voice going off), so the last
 * word wins and the bit is always the mic as the page last told it. The PUT is a panel write (`server/panelProof.ts`
 * closes every unlisted write), so only Nakama's own window and its tray can make it.
 */
export const MIC_WANTED_ROUTE = '/api/voice/mic';
/** Every change, and the current state on connect, as one `MicWantedSnapshot` per message. */
export const MIC_WANTED_EVENTS = '/ws/voice-mic';
/** The page's own id on its PUT, echoed on the change it caused, so a page never obeys its own report. */
const MIC_ORIGIN_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
export interface MicWantedSnapshot {
  on: boolean;
  /** Counts every change this launch; 0 = never set. */
  seq: number;
  /** The page id that made the last change; absent = the tray (or any caller with no id). */
  origin?: string;
}
export interface MicWantedBody { on: boolean; origin?: string }
export function isMicWantedSnapshot(raw: unknown): raw is MicWantedSnapshot {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as MicWantedSnapshot;
  return typeof s.on === 'boolean' && Number.isSafeInteger(s.seq) && s.seq >= 0 &&
    (s.origin === undefined || (typeof s.origin === 'string' && MIC_ORIGIN_PATTERN.test(s.origin)));
}
/** The PUT's body, or null: `on` must be a boolean, and an origin, when sent, a short plain id. No other field is kept. */
export function parseMicWantedBody(raw: unknown): MicWantedBody | null {
  if (!raw || typeof raw !== 'object') return null;
  const { on, origin } = raw as Record<string, unknown>;
  if (typeof on !== 'boolean') return null;
  if (origin === undefined) return { on };
  return typeof origin === 'string' && MIC_ORIGIN_PATTERN.test(origin) ? { on, origin } : null;
}

/** The bus event type a consumer subscribes to (dotted, like `reply.draft` and `persona.state`). */
export const SPOKEN_UTTERANCE_TOPIC = 'spoken.utterance' as const;
/** Where a spoken line was born. A consumer filters by it; an audition never appears at all. */
export const SPOKEN_SOURCES = [
  'conversation', // the voice CLI's reply to the streamer's mic
  'chat', // a chat mention or command reply from the main CLI
  'alert', // a stream-event line (follow, raid, …)
  'thought', // an idle thought
  'manual', // a say posted straight to the avatar command route
  'plugin', // a line a connected agent asked for through the plugin door (`./plugin.ts`); nothing stamps it until the door is built
] as const;
export type SpokenSource = (typeof SPOKEN_SOURCES)[number];
/** The longest phrase the renderer hands Pocket (its per-request guard). */
export const SPOKEN_PHRASE_MAX_CHARS = 700;
export interface SpokenUtterance {
  type: typeof SPOKEN_UTTERANCE_TOPIC;
  personaId: string;
  /** The reply this phrase belongs to: the hub's `sayId`, one per spoken line. */
  replyId: string;
  /** 0-based order of the phrase inside its reply. `(replyId, phraseIndex)` is the event's key. */
  phraseIndex: number;
  /** The phrase as handed to Pocket (already sanitized for speech by the hub). */
  text: string;
  /** Epoch ms the phrase's audio started playing. */
  startedAt: number;
  /** Epoch ms the phrase's audio ends, when known at emit time (absent while it still streams). */
  endedAt?: number;
  source: SpokenSource;
}
/** Every key of the event, in order: the runtime half of the equality pin. */
export const SPOKEN_UTTERANCE_FIELDS = [
  'type', 'personaId', 'replyId', 'phraseIndex', 'text', 'startedAt', 'endedAt', 'source',
] as const satisfies readonly (keyof SpokenUtterance)[];
/** Phrases the daemon keeps for a page that reloads (`voice/spokenHistory.ts`), and the most one read returns. */
export const SPOKEN_HISTORY_MAX = 200;
/** The one read of that history: `{ utterances }`, oldest first, `?limit=` taking the newest. */
export const SPOKEN_UTTERANCES_ROUTE = '/api/voice/utterances';
/** Pocket's speaking pace at rate 1: 59 ms per character measured over 7 real phrases (58 to 74). */
export const SPOKEN_ESTIMATE_MS_PER_CHAR = 60;
export const SPOKEN_ESTIMATE_MIN_MS = 800;
export const SPOKEN_ESTIMATE_MAX_MS = SPOKEN_PHRASE_MAX_CHARS * SPOKEN_ESTIMATE_MS_PER_CHAR;
/**
 * When a phrase ends, in epoch ms, never before it starts: its own `endedAt`, else `nextStartedAt`, else an
 * estimate from the text's length. Pass the next phrase of the SAME reply only: the next reply can start much
 * later. The estimate ignores the persona's rate, which the event doesn't carry. `endedAt` is absent on most
 * phrases and on nearly every reply's last one, so the estimate is a common answer, not a rare one.
 */
export function spokenEndsAt(u: Pick<SpokenUtterance, 'text' | 'startedAt' | 'endedAt'>, nextStartedAt?: number): number {
  if (u.endedAt !== undefined && Number.isFinite(u.endedAt) && u.endedAt >= u.startedAt) return u.endedAt;
  if (nextStartedAt !== undefined && Number.isFinite(nextStartedAt) && nextStartedAt > u.startedAt) return nextStartedAt;
  return u.startedAt + Math.min(SPOKEN_ESTIMATE_MAX_MS, Math.max(SPOKEN_ESTIMATE_MIN_MS, u.text.length * SPOKEN_ESTIMATE_MS_PER_CHAR));
}

/**
 * The voice install (the open Pocket weights, one button, 2026-12-07). Nakama installs its own
 * voice and ears into its own data folder from a fixed list of the publishers' addresses, each pinned and
 * checksum-checked. Until that folder is filled, an existing Voice Library on this PC keeps speaking; once it is filled,
 * Nakama uses it alone and never reads the library again.
 */
export const VOICE_INSTALL_ROUTE = '/api/voice/install';
/** The install's steps, in order, each with the name a screen shows. */
export const VOICE_INSTALL_STEPS = ['runtime', 'packages', 'speech', 'voices', 'hearing', 'finish'] as const;
export type VoiceInstallStep = typeof VOICE_INSTALL_STEPS[number];
export const VOICE_INSTALL_STEP_NAMES: Readonly<Record<VoiceInstallStep, string>> = {
  runtime: 'Getting the voice runtime',
  packages: 'Getting the speech packages',
  speech: 'Getting the speaking model',
  voices: 'Getting the built-in voices',
  hearing: 'Getting the listening model',
  finish: 'Finishing up',
};
/** Where the voice the companion uses comes from: Nakama's own folder, the Voice Library on this PC, or nowhere yet. */
const VOICE_SOURCES = ['nakama', 'library', 'none'] as const;
export type VoiceSource = typeof VOICE_SOURCES[number];
const VOICE_INSTALL_STATES = ['idle', 'installing', 'failed', 'done'] as const;
export type VoiceInstallState = typeof VOICE_INSTALL_STATES[number];
/** Bytes the install downloads (the exact sum of the fixed list), and the folder it leaves on disk (measured on a real install,
 *  2026-12-07: 1,702,849,056 bytes; about 0.2 GB more is used for a moment while the wheels unpack). */
export const VOICE_INSTALL_DOWNLOAD_BYTES = 1_223_241_017;
export const VOICE_INSTALL_DISK_BYTES = 1_702_849_056;
/** The first run's question (draft wording, not yet final). */
export const VOICE_INSTALL_QUESTION =
  'Install the voice engine? Your companion gets its voice and ears. It downloads about 1.2 GB and uses about 1.7 GB on this PC.';
/** What a mic refusal says while no voice is installed, and the action a screen offers beside it. */
export const VOICE_NOT_INSTALLED_ACTION = 'Install voice engine';
export const VOICE_NOT_INSTALLED_REASON = 'The mic needs the voice engine. Install voice engine to talk with your companion.';
/** The one "is the voice installed" fact the daemon answers on GET VOICE_INSTALL_ROUTE (POST starts or retries). */
export interface VoiceInstallSnapshot {
  /** A voice the companion can speak and hear with is on this PC: Nakama's own folder, or the library before it is filled. */
  installed: boolean;
  source: VoiceSource;
  state: VoiceInstallState;
  /** The step running, or the one that failed. */
  step?: VoiceInstallStep;
  stepName?: string;
  bytesDone: number;
  bytesTotal: number;
  /** A failure, as one plain sentence; text mode stays whatever it says. */
  error?: string;
  downloadBytes: number;
  diskBytes: number;
  question: string;
}
/** A mic PUT refused for want of a voice: HTTP 409 with this body. */
export interface MicRefusal { error: string; action: typeof VOICE_NOT_INSTALLED_ACTION; installed: false }

/** The built-in voices Nakama ships, with the licence and credit each one carries. cosette and jean (CC BY-NC) never ship. */
interface BuiltInVoice { id: string; label: string; license: 'CC0-1.0' | 'CC-BY-4.0'; credit?: string }
const VCTK = 'From the Voice Cloning Toolkit (VCTK) dataset, University of Edinburgh (https://datashare.ed.ac.uk/handle/10283/3443), CC BY 4.0. Voice embedding by Kyutai (kyutai/tts-voices, Pocket TTS).';
const voice = (id: string, license: BuiltInVoice['license'], credit?: string): BuiltInVoice => ({
  id, label: id.split('_').map(w => w[0]!.toUpperCase() + w.slice(1)).join(' '), license, ...(credit ? { credit } : {}),
});
export const NAKAMA_VOICES: readonly BuiltInVoice[] = [
  ...['marius', 'javert', 'bill_boerst', 'peter_yearsley', 'stuart_bell', 'caro_davy'].map(id => voice(id, 'CC0-1.0')),
  voice('alba', 'CC-BY-4.0', 'Voice-acted by Alba MacKenna, CC BY 4.0. Voice embedding by Kyutai (kyutai/tts-voices, Pocket TTS).'),
  ...['azelma', 'anna', 'vera', 'fantine', 'charles', 'paul', 'eponine', 'george', 'mary', 'jane', 'michael', 'eve']
    .map(id => voice(id, 'CC-BY-4.0', VCTK)),
];
