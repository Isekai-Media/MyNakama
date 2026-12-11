/**
 * Dev events: the line between Nakama and the Dev Suite. Behind one dev-only flag the
 * daemon emits one small structured event per step a turn passes, on its own loopback port; the Dev Suite reads it.
 *
 * An event carries no personal data: no transcript text, no names, no paths. `service` is a Dev Suite registry id
 * (never renamed, never reused), `code` a stable name from `DEV_EVENT_CODES`, `trace` a random id that follows one
 * turn. Every code is bound to its one service and its one state here, so an emitter names only the code.
 */

const DEV_EVENT_VERSION = 1 as const;
/** The flag: the loopback port the daemon serves dev events on. Absent or not a port = off (no listener, no event). */
export const DEV_EVENTS_PORT_ENV = 'NAKAMA_DEV_EVENTS_PORT';
/** The one page origin the dev port answers is the Dev Suite's; this flag overrides it with an exact `http://127.0.0.1:<port>`. */
export const DEV_EVENTS_ORIGIN_ENV = 'NAKAMA_DEV_EVENTS_ORIGIN';
/** The Dev Suite page's own port (its `serve.mjs` default), so `http://127.0.0.1:4390` is the dev port's default origin. */
export const DEV_SUITE_DEFAULT_PORT = 4390;
type DevEventState = 'ok' | 'warn' | 'error';

/**
 * One code's binding: its registry service, its state, its plain line, and (for a failure) the registry failure point
 * it lights, as `<line id>!<key>` (the Dev Suite registry's id rule). A code with no `point` is a node-level code: a
 * step that went through, or a failure with no one named point (it rides beside a pointed code).
 */
interface CodeEntry { service: string; state: DevEventState; says: string; point?: string }

// The registry lines of the voice-chat pipelines (registry `voice-in` and `voice-out`), for the points below.
const MIC_TO_VOICE = 'nakama.ui.voice->nakama.voice.service';
const VOICE_TO_LIBRARY = 'nakama.voice.service->ext.voicelibrary.contract';
const VOICE_TO_NEMOTRON = 'nakama.voice.service->ext.voicelibrary.nemotron';
const VOICE_TO_POCKET = 'nakama.voice.service->ext.voicelibrary.pocket';
const PAGE_TO_HTTP = 'nakama.ui.voice->nakama.daemon.http';
const HTTP_TO_LAYER = 'nakama.daemon.http->nakama.security.layer';
const LAYER_TO_TURN = 'nakama.security.layer->nakama.brain.conversation';
const TURN_TO_POOL = 'nakama.brain.conversation->nakama.brain.pool';
const TURN_TO_SPEECH = 'nakama.brain.conversation->nakama.alerts.brain';
const SPEECH_TO_HUB = 'nakama.alerts.brain->nakama.body.hub';
const HUB_TO_PAGE = 'nakama.body.hub->nakama.ui.overlay';
const PAGE_TO_HUB = 'nakama.ui.overlay->nakama.body.hub';
const at = (line: string, key: string): string => `${line}!${key}`;

/** Every dev event code, in one place. Add codes; never rename or reuse one (a pinned test is named after it). */
export const DEV_EVENT_CODES = {
  // The voice-in subsystem (registry pipeline `voice-in`), in the order a turn passes.
  VOICE_LIBRARY_READ: { service: 'ext.voicelibrary.contract', state: 'ok', says: 'The Voice Library contract was read and its hashes held.' },
  VOICE_LIBRARY_UNAVAILABLE: { service: 'ext.voicelibrary.contract', state: 'error', says: 'The Voice Library contract could not be read, failed its hashes, or its engines are not ready.' },
  NEMOTRON_HEARD: { service: 'ext.voicelibrary.nemotron', state: 'ok', says: 'The hearing worker turned the final audio of a sentence into text.' },
  NEMOTRON_FAILED: { service: 'ext.voicelibrary.nemotron', state: 'error', says: 'The hearing worker failed to load or answered badly; it was stopped and the sentence is lost.' },
  VOICE_SENTENCE_HEARD: { service: 'nakama.voice.service', state: 'ok', says: 'A whole sentence was heard and handed back to the page.' },
  VOICE_REQUEST_REFUSED: { service: 'nakama.voice.service', state: 'error', says: 'The voice service refused a hearing request (bad audio, queue full, a retired thought, voice off).' },
  TURN_RECEIVED: { service: 'nakama.daemon.http', state: 'ok', says: 'The page posted a heard sentence as a spoken turn, and it joined the sentence the daemon heard.' },
  TURN_UNJOINED: { service: 'nakama.daemon.http', state: 'warn', says: 'A spoken turn arrived that matches no sentence heard in the last minute; it starts a new trace.' },
  TURN_UNAVAILABLE: { service: 'nakama.daemon.http', state: 'error', says: 'A spoken turn arrived and no conversation is wired (503).', point: at(LAYER_TO_TURN, 'conversation-missing') },
  LAYER_NOT_COMPOSED: { service: 'nakama.security.layer', state: 'warn', says: 'The security layer is not composed for the mic; the sentence went to the brain unchecked.' },
  LAYER_ALLOWED: { service: 'nakama.security.layer', state: 'ok', says: 'The security layer allowed the sentence.' },
  LAYER_HELD: { service: 'nakama.security.layer', state: 'warn', says: 'The security layer held the sentence for the streamer\'s review.', point: at(HTTP_TO_LAYER, 'mic-held') },
  LAYER_DROPPED: { service: 'nakama.security.layer', state: 'error', says: 'The security layer dropped the sentence; it never reached the brain.', point: at(HTTP_TO_LAYER, 'mic-dropped') },
  POOL_ANSWERED: { service: 'nakama.brain.pool', state: 'ok', says: 'The conversation role\'s CLI took the turn and answered.' },
  POOL_NO_PERSONA: { service: 'nakama.brain.pool', state: 'error', says: 'No persona is On, so no CLI can take the turn.', point: at(TURN_TO_POOL, 'no-persona') },
  POOL_CLI_NOT_READY: { service: 'nakama.brain.pool', state: 'error', says: 'The conversation role\'s CLI is still starting or blocked.', point: at(TURN_TO_POOL, 'cli-not-ready') },
  POOL_REPLY_TIMEOUT: { service: 'nakama.brain.pool', state: 'error', says: 'The CLI did not reply within the role\'s wait.', point: at(TURN_TO_POOL, 'reply-timeout') },
  TURN_ANSWERED: { service: 'nakama.brain.conversation', state: 'ok', says: 'The spoken turn ended with a reply to speak.' },
  TURN_SILENT: { service: 'nakama.brain.conversation', state: 'ok', says: 'The spoken turn ended and the persona chose silence.' },
  PERSONA_LOADING: { service: 'nakama.brain.conversation', state: 'warn', says: 'The persona is still loading; the turn was refused with the reason.', point: at(LAYER_TO_TURN, 'persona-loading') },
  TURN_FAILED: { service: 'nakama.brain.conversation', state: 'error', says: 'The spoken turn failed (see the pool for a named cause).', point: at(LAYER_TO_TURN, 'turn-failed') },
  // Voice chat (Dev Suite v1): each failure point of the two pipelines the daemon notices, one code each.
  VOICE_OFF: { service: 'nakama.voice.service', state: 'error', says: 'Voice is off: the page\'s voice socket was closed as it opened.', point: at(MIC_TO_VOICE, 'voice-off') },
  VOICE_CONNECT_SLOW: { service: 'nakama.ui.voice', state: 'error', says: 'The page\'s voice socket did not open in time (the page told the daemon).', point: at(MIC_TO_VOICE, 'connect-slow') },
  VOICE_CLIENT_SLOW: { service: 'nakama.voice.service', state: 'error', says: 'The page fell behind on audio packets and its socket was closed.', point: at(MIC_TO_VOICE, 'client-slow') },
  VOICE_QUEUE_FULL: { service: 'nakama.voice.service', state: 'error', says: 'Sixteen requests of one kind were already waiting; this one was refused.', point: at(MIC_TO_VOICE, 'queue-full') },
  VOICE_BAD_REQUEST: { service: 'nakama.voice.service', state: 'error', says: 'A request on the voice socket was not in the expected shape; the socket was closed.', point: at(MIC_TO_VOICE, 'bad-request') },
  AUDIO_SUSPENDED: { service: 'nakama.ui.voice', state: 'warn', says: 'The browser will not play audio until the page is clicked (the page told the daemon).', point: at(MIC_TO_VOICE, 'audio-suspended') },
  MIC_STOPPED: { service: 'nakama.ui.voice', state: 'error', says: 'The speech connection was lost while the mic was on; the mic was turned off.', point: at(MIC_TO_VOICE, 'mic-stopped') },
  MIC_EVENTS_CAPPED: { service: 'nakama.voice.service', state: 'warn', says: 'The page sent mic events faster than their cap; later lines are dropped until it refills.', point: at(MIC_TO_VOICE, 'mic-events-capped') },
  LIBRARY_NOT_PUBLISHED: { service: 'ext.voicelibrary.contract', state: 'error', says: 'The Voice Library is not on this computer, or its contract was never published.', point: at(VOICE_TO_LIBRARY, 'not-published') },
  LIBRARY_INTEGRITY: { service: 'ext.voicelibrary.contract', state: 'error', says: 'A Voice Library contract file does not match its published hash or shape.', point: at(VOICE_TO_LIBRARY, 'integrity') },
  LIBRARY_ENGINES_NOT_READY: { service: 'ext.voicelibrary.contract', state: 'error', says: 'The speech or the hearing engine is not installed or not ready.', point: at(VOICE_TO_LIBRARY, 'engines-not-ready') },
  LIBRARY_CONTRACT_VERSION: { service: 'ext.voicelibrary.contract', state: 'error', says: 'The Voice Library publishes a contract version Nakama does not read.', point: at(VOICE_TO_LIBRARY, 'contract-version') },
  LIBRARY_WORKER_METADATA: { service: 'ext.voicelibrary.contract', state: 'error', says: 'An engine\'s worker entry in the Voice Library is incomplete.', point: at(VOICE_TO_LIBRARY, 'worker-metadata') },
  NEMOTRON_LOAD_SLOW: { service: 'ext.voicelibrary.nemotron', state: 'error', says: 'The hearing engine did not load or answer in time; the worker was stopped.', point: at(VOICE_TO_NEMOTRON, 'load-slow') },
  NEMOTRON_BAD_RESULT: { service: 'ext.voicelibrary.nemotron', state: 'error', says: 'The hearing worker\'s answer was not text with a time.', point: at(VOICE_TO_NEMOTRON, 'bad-result') },
  NEMOTRON_RESTARTED: { service: 'ext.voicelibrary.nemotron', state: 'error', says: 'The hearing worker failed mid-sentence; every open thought was retired and the sentence is lost.', point: at(VOICE_TO_NEMOTRON, 'worker-restart') },
  VOICE_SESSION_LIMIT: { service: 'nakama.voice.service', state: 'error', says: 'Too many thoughts were opened on one connection; the mic must reconnect.', point: at(VOICE_TO_NEMOTRON, 'session-limit') },
  TALK_STATUS_UNKNOWN: { service: 'nakama.ui.voice', state: 'error', says: 'The page could not read the conversation\'s state; the mic was turned off.', point: at(PAGE_TO_HTTP, 'status-unknown') },
  LAYER_RELEASE_FAILED: { service: 'nakama.daemon.http', state: 'error', says: 'A held sentence was released and its turn then failed.', point: at(HTTP_TO_LAYER, 'released-line-failed') },
  // The reply, spoken: the turn hands its lines to the mouth, the say lane plays them, the page speaks and ends.
  REPLY_HANDED: { service: 'nakama.brain.conversation', state: 'ok', says: 'The turn handed a line of its reply to the mouth.' },
  SAY_NOT_VOICED: { service: 'nakama.body.hub', state: 'warn', says: 'Voice is off or muted: the reply line was shown as text and not spoken.', point: at(TURN_TO_SPEECH, 'voice-off') },
  SAY_NOTHING_SPEAKABLE: { service: 'nakama.body.hub', state: 'warn', says: 'A reply line had nothing left to say once cleaned, so it was not spoken.', point: at(SPEECH_TO_HUB, 'nothing-speakable') },
  SAY_ON_LANE: { service: 'nakama.body.hub', state: 'ok', says: 'The reply line took the say lane and was sent to the speaking page.' },
  SAY_SEND_FAILED: { service: 'nakama.body.hub', state: 'error', says: 'The reply line could not be written to a page\'s socket.', point: at(HUB_TO_PAGE, 'send-failed') },
  SAY_NOBODY_LISTENING: { service: 'nakama.body.hub', state: 'error', says: 'The reply line took the lane while no page was connected; it went nowhere.', point: at(HUB_TO_PAGE, 'nobody-listening') },
  POCKET_SPOKE: { service: 'ext.voicelibrary.pocket', state: 'ok', says: 'The speech engine turned a phrase into audio and it streamed to the page.' },
  POCKET_FAILED: { service: 'ext.voicelibrary.pocket', state: 'error', says: 'The speech worker answered with an error, or failed to start; the phrase is not spoken.', point: at(VOICE_TO_POCKET, 'worker-error') },
  POCKET_LOAD_SLOW: { service: 'ext.voicelibrary.pocket', state: 'error', says: 'The speech engine did not load, or a phrase did not finish, in time.', point: at(VOICE_TO_POCKET, 'load-slow') },
  VOICE_FALLBACK: { service: 'nakama.voice.service', state: 'warn', says: 'The wanted voice is not in the library; the fallback voice spoke.', point: at(VOICE_TO_POCKET, 'voice-missing') },
  POCKET_NO_VOICES: { service: 'nakama.voice.service', state: 'error', says: 'The Voice Library holds no voice at all.', point: at(VOICE_TO_POCKET, 'no-voices') },
  POCKET_BAD_AUDIO: { service: 'nakama.voice.service', state: 'error', says: 'An audio packet from the speech worker was malformed or out of order.', point: at(VOICE_TO_POCKET, 'bad-audio') },
  SPOKEN_ENDED: { service: 'nakama.ui.overlay', state: 'ok', says: 'The page finished speaking the reply line; the say lane moved on.' },
  RENDERER_ERROR: { service: 'nakama.ui.overlay', state: 'error', says: 'A speaking page reported an error of its own.', point: at(PAGE_TO_HUB, 'renderer-error') },
  RENDERER_CLOSED: { service: 'nakama.ui.overlay', state: 'warn', says: 'A page\'s socket closed (OBS shut it, or the page left).', point: at(PAGE_TO_HUB, 'source-closed') },
} as const satisfies Record<string, CodeEntry>;

export type DevEventCode = keyof typeof DEV_EVENT_CODES;

/** One dev event, exactly this shape on the wire (one JSON object per server-sent `data:` line). */
export interface DevEvent {
  v: typeof DEV_EVENT_VERSION;
  service: string;
  state: DevEventState;
  code: DevEventCode;
  trace: string;
  at: number;
}

/** The dev port's routes. */
export const DEV_EVENTS_ROUTES = {
  /** Server-sent events: the recent ring replayed, then every new event. */
  stream: '/events',
  /** The recent ring as JSON. */
  recent: '/recent',
  /** `DEV_EVENT_CODES` as JSON, for the reader's plain lines. */
  codes: '/codes',
  /** Step 3's test hook: POST `{ pcm }` (base64 float32, 16 kHz mono) to hear it and send it as a spoken turn. */
  voiceTurn: '/trigger/voice-turn',
  /** The voice-out test hook: POST `{ trace? }` to hand a fixture reply line to the mouth under that trace (the brain's stand-in). */
  reply: '/trigger/reply',
} as const;

/** The header a trigger POST must carry, so a page on another origin needs a preflight the port refuses. */
export const DEV_TRIGGER_HEADER = 'x-nakama-dev';

export function devEvent(code: DevEventCode, trace: string, at: number = Date.now()): DevEvent {
  const entry: CodeEntry = DEV_EVENT_CODES[code];
  return { v: DEV_EVENT_VERSION, service: entry.service, state: entry.state, code, trace, at };
}

/**
 * A trace id as the daemon mints it: `t-` and 12 hex digits, random. A final's transcribe result carries one back to the
 * page (dev events on only), and the page echoes it as `trace` in its converse POST so the turn joins exactly.
 */
const DEV_TRACE_PATTERN = /^t-[0-9a-f]{12}$/;
export const isDevTrace = (value: unknown): value is string => typeof value === 'string' && DEV_TRACE_PATTERN.test(value);
