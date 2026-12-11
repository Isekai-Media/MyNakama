import { extname } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AvatarHub } from '../../avatar/hub.js';
import type { ThoughtDirector } from '../../avatar/thoughtDirector.js';
import { STUDIO_OP_NAMES, type AvatarCommand, type ManeuverClip, type StudioOpWire } from '../../avatar/types.js';
import {
  libraryRoot,
  listProps,
  listWorlds,
  resolveInLibrary,
} from '../../avatar/library.js';
import { discoverVoicePacks } from '../../avatar/voicePacks.js';
import type { EventBus } from '../../core/eventBus.js';
import { type PersonaStore } from '../../personas/store.js';
import type { PersonaManager } from '../../personas/manager.js';
import { turnRefusalReason, type ConversationService, type ConverseVoiceOverride, type ConverseWakeTurn } from '../../avatar/conversation.js';
import { HEARD_REASONS, HEARD_ROUTE, type HeardBody } from '@nakama/contracts/events';
import { WAKE_CONTEXT_LINE_MAX_CHARS, WAKE_CONTEXT_WINDOW_MS, type ConverseBody, type ConverseWake, type WakeContextLine } from '@nakama/contracts/brain';
import { cutWhole } from '@nakama/contracts/chatText';
import { heardLineReachesCli } from '../../memory/brainQuery.js';
import type { CliPool } from '../../avatar/cliPool.js';
import type { LayerCheck, SecurityLayerConfig } from '../../security/layer/contract.js';
import { sanitizeMicRecord, sanitizeText } from '../../security/layer/check.js';
import type { SecurityLayerLog } from '../../security/layer/log.js';
import { randomUUID } from 'node:crypto';
import type { MicSentenceEvent, MicSentenceFate } from '../../core/events.js';
import { logger } from '../../core/logger.js';
import { installKeepalive, type PingableSocket } from '../wsKeepalive.js';
import { streamFile } from '../assetStream.js';
import { companionPrefsCommand, type CompanionPreferences } from '../../settings/companionPrefs.js';
import type { DevEventCode } from '@nakama/contracts/devEvents';
import { AGENT_ROLE_LABEL } from '@nakama/contracts/agents';
import { mintTrace } from '../../diagnostics/devEvents/hub.js';
import { turnOutcomeCodes, type VoiceTurnDev } from '../../diagnostics/devEvents/voiceTurn.js';
import type { NakamaProfile } from '../../settings/profile.js';

/** The maneuvers the studio may ask for (contract M1). */
const MANEUVER_CLIPS: readonly ManeuverClip[] = ['fly_roll', 'fly_flip'];
/** A studio op is small (a clip name, an hour, a rectangle); a bigger body is not one (bytes of JSON). */
const STUDIO_OP_MAX = 2048;
/**
 * The self-speech tail (ms): after the mouth stops, the room still carries its echo and reverb, so a spoken turn
 * that lands this soon after the last say ended is refused as the companion's own voice. This is the daemon's second
 * lock, beside the Studio's half-duplex loop; the client's `REVERB_GRACE_MS` (300 ms) is its own, smaller grace.
 */
export const SELF_SPEECH_TAIL_MS = 2_000;

/** A page-minted id (a heard row, a wake, a context line's heard id): a UUID or a short token, never free text. */
const PAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** The most heard ids one wake may name; the last ones named are kept past it (the fence then caps them by size). */
const WAKE_CONTEXT_LINES_MAX = 64;
/** The band a heard row's `heardAt` must sit in, around the daemon's now (W4): it dates the row and picks its stream. */
const HEARD_AT_PAST_MS = 10 * 60_000;
const HEARD_AT_AHEAD_MS = 5_000;
/** The most rows the saved-sentence book keeps; past it the oldest go (only the last `WAKE_CONTEXT_WINDOW_MS` are read). */
const SAVED_SENTENCES_MAX = 512;
const isPageId = (v: unknown): v is string => typeof v === 'string' && PAGE_ID.test(v);
const isEpochMs = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** `POST HEARD_ROUTE`'s body, read field by field; null when any field is not its kind, or `heardAt` is outside
 *  [now - `HEARD_AT_PAST_MS`, now + `HEARD_AT_AHEAD_MS`] (W4). The text is trimmed. */
function readHeardBody(raw: unknown, now = Date.now()): HeardBody | null {
  if (!isObject(raw)) return null;
  const { id, text, heardAt, reason, personaId } = raw;
  if (!isPageId(id) || typeof text !== 'string' || !text.trim() || !isEpochMs(heardAt)) return null;
  if (heardAt < now - HEARD_AT_PAST_MS || heardAt > now + HEARD_AT_AHEAD_MS) return null;
  if (!(HEARD_REASONS as readonly unknown[]).includes(reason)) return null;
  if (personaId !== undefined && !isPageId(personaId)) return null;
  return { id, text: text.trim(), heardAt, reason: reason as HeardBody['reason'], ...(personaId !== undefined ? { personaId } : {}) };
}

/**
 * A converse body's `wake`, read field by field; null when any part is not its kind (W5: the page sends ids only;
 * a `context` of lines is not read, and without `contextIds` the wake is malformed). Ids are deduped, first named
 * kept, at most the last `WAKE_CONTEXT_LINES_MAX`.
 */
export function readWake(raw: unknown): ConverseWake | null {
  if (!isObject(raw) || !isPageId(raw.id) || !Array.isArray(raw.contextIds)) return null;
  const ids = raw.contextIds as unknown[];
  if (!ids.every(isPageId)) return null;
  return { id: raw.id, contextIds: [...new Set(ids as string[])].slice(-WAKE_CONTEXT_LINES_MAX) };
}

/** A `mic.sentence` as the record saved it: its fate, its saved text, when it was heard. */
interface SavedSentence { fate: MicSentenceFate; text: string; heardAt: number }

/**
 * THE WAKE CONTEXT, RESOLVED BY THE DAEMON (wake security read W5, W1, W6). The route keeps a book of every
 * `mic.sentence` on the bus: the same events the record's recorder saves (`memory/record/recorder.ts`), with the record's
 * one rule (W3, `memory/record/store.ts`): a `heard` event never rewrites a sentence whose fate is not `heard`. A wake's
 * ids are read against it: a row that is unknown, not heard, older than `WAKE_CONTEXT_WINDOW_MS`, or that fails the
 * chat tripwire (`heardLineReachesCli`, the pass side's ONE shared check, imported) is dropped. The saved text is
 * cut to `WAKE_CONTEXT_LINE_MAX_CHARS` once, here. Oldest first by `heardAt`, stable.
 */
export class SavedSentences {
  private readonly rows = new Map<string, SavedSentence>();
  saw(e: MicSentenceEvent): void {
    const before = this.rows.get(e.id);
    if (e.fate === 'heard' && before && before.fate !== 'heard') return;
    this.rows.delete(e.id);
    this.rows.set(e.id, { fate: e.fate, text: e.text, heardAt: e.heardAt });
    if (this.rows.size > SAVED_SENTENCES_MAX) this.rows.delete(this.rows.keys().next().value!);
  }
  context(ids: readonly string[], now = Date.now(), windowMs = WAKE_CONTEXT_WINDOW_MS): WakeContextLine[] {
    const lines: WakeContextLine[] = [];
    for (const heardId of ids) {
      const row = this.rows.get(heardId);
      if (!row || row.fate !== 'heard' || row.heardAt < now - windowMs || row.heardAt > now + HEARD_AT_AHEAD_MS) continue;
      if (!row.text.trim() || !heardLineReachesCli(row.text)) continue;
      lines.push({ heardId, text: cutWhole(row.text.trim(), WAKE_CONTEXT_LINE_MAX_CHARS), heardAt: row.heardAt });
    }
    return lines.map((l, i) => ({ l, i })).sort((a, b) => a.l.heardAt - b.l.heardAt || a.i - b.i).map(({ l }) => l);
  }
  /** Every heard row of the last `windowMs` (a turn's recent-context block, avatar/turnContext.ts), read with the
   *  wake's own checks. Read in memory only: nothing is written, whatever "Save everything heard" says. */
  recentHeard(windowMs: number, now = Date.now()): WakeContextLine[] {
    const ids = [...this.rows].filter(([, row]) => row.fate === 'heard' && row.heardAt >= now - windowMs).map(([id]) => id);
    return this.context(ids, now, windowMs);
  }
}

/** One studio op by its name and size; the OBS page reads every field before it acts. */
function isStudioOp(body: unknown): body is StudioOpWire {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const name = (body as { op?: unknown }).op;
  return (STUDIO_OP_NAMES as readonly unknown[]).includes(name) && JSON.stringify(body).length <= STUDIO_OP_MAX;
}

interface AvatarRouteDeps {
  hub: AvatarHub;
  store: PersonaStore;
  bus: EventBus;
  /** Idle "random thoughts" director, toggled via POST /api/avatar/idle-thoughts. */
  thoughts?: ThoughtDirector;
  /** Spoken streamer↔co-host conversation loop (mic → conversation CLI → TTS). */
  conversation?: ConversationService;
  /** Role-specialized CLI pool (the manager pattern) — /api/clis list + warm-up. */
  cliPool?: CliPool;
  /** `<dataDir>/stream` — the Data Scientist's rolling SUMMARY.md artifact. */
  /** The stream notes' folder, `<knowledge root>/streams`. A function is read on every request, so a mid-session path
   *  change is followed; a string (today's composition) is fixed at boot. */
  streamDir?: string | (() => string);
  /** The running session's newest stream summary, from the memory store. `/api/stream/summary` reads this, never a file. */
  streamSummary?: () => { text: string; at: number } | null;
  /** For the Overview CLI panel — the MAIN chat/alert CLIs. */
  manager?: PersonaManager;
  /** The five first-screen settings: a renderer is greeted with the size, energy and range on connect. */
  companionPrefs?: () => CompanionPreferences;
  /** The profile, which decides an unset energy. */
  profile?: () => NakamaProfile | null;
  /** More greetings for a new renderer (the latest behaviour script while it still plays). */
  greetings?: () => AvatarCommand[];
  /** The security layer for the mic (B1): `check` is the stream's `security/layer/check.ts`, the config the settings
   *  store's `securityLayer()`, the markers the conversation persona's. Absent until composed: the turn goes as today. */
  securityLayer?: MicSecurityLayer;
  /** Voice-in dev events (the dev flag only; `devEvents/`): each step of a spoken turn under its trace. Absent = none. */
  devVoice?: VoiceTurnDev;
}

export interface MicSecurityLayer {
  check: LayerCheck;
  config: () => SecurityLayerConfig;
  markers?: () => readonly string[];
  /** The layer's one log (shared with chat, commands and alerts): the mic's drops are recorded and its holds parked. */
  log?: SecurityLayerLog;
}

/**
 * Avatar control channel. Renderers (the three.js overlay, Studio preview, Unity
 * sidecar) connect to `GET /avatar` as WebSocket clients and exchange the JSON
 * line protocol (commands down, telemetry up). The Studio + brain push commands
 * via `POST /api/avatar/command`. Diagnostics + live state are read via REST.
 */
export async function avatarRoutes(app: FastifyInstance, deps: AvatarRouteDeps): Promise<void> {
  const { hub } = deps;
  // The saved sentences a wake's ids are read against (W5): every mic.sentence on the bus, as the record saves them.
  const saved = new SavedSentences();
  const offSaved = deps.bus.subscribe((e) => { if (e.type === 'mic.sentence') saved.saw(e); });
  app.addHook('onClose', async () => { offSaved(); });

  app.get<{ Querystring: { source?: string } }>(
    '/avatar',
    { websocket: true },
    (socket, req) => {
      const source = (req.query?.source ?? 'unknown').slice(0, 24);
      const conn = hub.addClient(
        (msg) => {
          if (socket.readyState === 1) socket.send(msg);
        },
        source,
        () => {
          try {
            socket.close();
          } catch {
            /* already closing */
          }
        },
      );

      if (source === 'listen') conn.send(JSON.stringify({ v: 1, cmd: 'listenReady', rendererId: conn.id }));
      // Greet the new renderer with the companion's size, so the OBS overlay need not open /ws.
      if (deps.companionPrefs) conn.send(JSON.stringify(companionPrefsCommand(deps.companionPrefs(), deps.profile?.() ?? null)));
      for (const cmd of deps.greetings?.() ?? []) conn.send(JSON.stringify(cmd));

      socket.on('message', (data: unknown) => {
        hub.onTelemetry(String(data), conn);
      });

      const stopKeepalive = installKeepalive(socket as unknown as PingableSocket, '/avatar');

      const cleanup = () => {
        hub.removeClient(conn.id);
        stopKeepalive();
      };
      socket.on('close', cleanup);
      socket.on('error', (err: unknown) => {
        logger.debug({ err }, 'avatar ws error');
        cleanup();
      });
    },
  );

  // Push a command/intent to every connected renderer (Studio test controls + brain).
  app.post<{ Body: AvatarCommand }>('/api/avatar/command', async (req, reply) => {
    const cmd = req.body;
    if (!cmd || typeof cmd !== 'object' || typeof (cmd as { cmd?: unknown }).cmd !== 'string') {
      return reply.status(400).send({ error: 'invalid', message: 'body must be an avatar command' });
    }
    hub.send(cmd);
    return { ok: true, renderers: hub.rendererCount };
  });

  // Observability: the command/telemetry trace ring + live renderer state.
  app.get<{ Querystring: { limit?: string } }>('/api/avatar/diagnostics', async (req) => {
    const limit = Math.min(Number(req.query?.limit ?? 200) || 200, 400);
    return { entries: hub.diagnostics(limit), state: hub.snapshot() };
  });

  app.get('/api/avatar/state', async () => hub.snapshot());

  // One dragon source: the studio drives the OBS dragon (sent to `overlay` renderers only), and reads its state back.
  app.post<{ Body: unknown }>('/api/avatar/studio', async (req, reply) => {
    if (!isStudioOp(req.body)) {
      return reply.status(400).send({ error: 'invalid', message: `body must be one studio op: ${STUDIO_OP_NAMES.join(', ')}` });
    }
    const renderers = hub.relayStudio(req.body);
    if (renderers === 0) return reply.status(409).send({ error: 'not_live', message: 'no OBS source is connected' });
    return { ok: true, renderers };
  });

  app.get('/api/avatar/studio-state', async () => hub.studioSnapshot());

  // Force-close a specific renderer connection (Studio "kick a stale/duplicate
  // OBS source"). Useful after testing leaves orphaned overlay clients connected.
  app.post<{ Params: { id: string } }>('/api/avatar/renderers/:id/close', async (req, reply) => {
    const ok = hub.kick(req.params.id);
    if (!ok) return reply.status(404).send({ error: 'not_found', message: `no renderer '${req.params.id}'` });
    return { ok: true, renderers: hub.rendererCount };
  });

  // Idle "random thoughts" toggle — when on, the director shows a one-sentence
  // thought ~per minute while idle (s-idle-thoughts). GET reports current state.
  // ── Spoken conversation (Studio mic → conversation CLI → TTS) — s-voice-in-convo ──
  // Resolves once the persona's reply has been decoded (and handed to the say path), so
  // the Studio knows the reply text + when to lift its echo-suppression window.
  // ── THE HEARD ROUTE (wake mode; design "Nakama wake word — design" §A; pinned by server/routes/avatarWake.test.ts) ──
  // A sentence the mic heard and the page did NOT send: SAVED only, as a `mic.sentence` with fate `heard`. It never
  // meets the mic layer's check here and never the conversation, a mint or the yes. It DOES reach CLIs later, as data
  // (W1): the learning pass and the ten-minute pass read heard rows, and a wake's context fence carries them. Each of
  // those readers asks the chat tripwire first (`heardLineReachesCli`, memory/brainQuery.ts), so a viewer's line read
  // aloud meets the same wall as chat; the row itself is kept whole, the truth of what was said. Its text is saved
  // like a converse sentence's: the persona's markers cut, the record's cap. `heardAt` must be near now (W4). The
  // page mints the id, so a retry is the same row (the record upserts on it; a sent row is never rewritten, W3).
  app.post<{ Body: unknown }>(HEARD_ROUTE, async (req, reply) => {
    const body = readHeardBody(req.body);
    if (!body) return reply.status(400).send({ ok: false, error: 'invalid', message: 'body must be { id, text, heardAt, reason }, heardAt within the last 10 minutes' });
    const personaId = body.personaId ?? deps.manager?.activeForRoles()?.id;
    const event: MicSentenceEvent = {
      type: 'mic.sentence', id: body.id, ...(personaId ? { personaId } : {}),
      text: sanitizeMicRecord(body.text, deps.securityLayer?.markers?.() ?? []), heardAt: body.heardAt, at: Date.now(), fate: 'heard', reason: body.reason,
    };
    deps.bus.publish(event);
    return { ok: true, id: body.id };
  });

  app.post<{ Body: Partial<ConverseBody<ConverseVoiceOverride>> }>('/api/avatar/converse', async (req, reply) => {
    const dev = deps.devVoice;
    if (!deps.conversation) {
      dev?.sink.emit('TURN_UNAVAILABLE', mintTrace());
      return reply.status(503).send({ ok: false, error: 'conversation unavailable' });
    }
    const text = (req.body?.text ?? '').trim();
    if (!text) return reply.status(400).send({ ok: false, error: 'text required' });
    // A WOKEN ASK (wake mode, design §E): `wake` names the heard rows before the wake by id (W5). Checked before
    // anything else runs; the daemon reads their saved text itself (`SavedSentences`), the ask alone meets the layer
    // below, and the context goes to the conversation as data in its own fence.
    const wakeBody = req.body?.wake;
    const wake = wakeBody === undefined ? null : readWake(wakeBody);
    if (wakeBody !== undefined && !wake) return reply.status(400).send({ ok: false, error: 'invalid wake' });
    /** The heard rows the Brain was given (told by the conversation once the fence is built). */
    let contextIds: string[] | undefined;
    // THE TALK BOX: `typed: true` labels the turn as typed and lifts no guard (the
    // self-speech 409 and the layer below still run, as the mic). Anything but `true` is ignored, never passed on.
    const typed = req.body?.typed === true ? { typed: true as const } : undefined;
    const wakeTurn: ConverseWakeTurn | undefined = wake ? { context: saved.context(wake.contextIds), fenced: (ids) => { contextIds = ids; } } : undefined;
    // Dev events: the turn joins the trace minted when its sentence was heard, the page's echo first (diagnostics/devEvents/voiceInTraces.ts).
    const joined = dev?.traces.turn(text, req.body?.trace);
    const devEmit = (codes: readonly DevEventCode[]): void => { if (dev && joined) for (const code of codes) dev.sink.emit(code, joined.trace); };
    // Each reply line carries the turn's trace on to the mouth (diagnostics/devEvents/voiceOut.ts): the hub names it by its say id.
    const devSay = (sayId: string): void => { if (dev?.says && joined) { dev.says.link(sayId, joined.trace); devEmit(['REPLY_HANDED']); } };
    devEmit([joined?.joined ? 'TURN_RECEIVED' : 'TURN_UNJOINED']);
    // `voice` = the Studio's currently-auditioned voice (un-gated preview override) — so
    // switching Pocket ↔ Chatterbox in the picker changes the conversation voice live.
    // The mic behind the security layer (B1; pinned by server/routes/avatarMicLayer.test.ts): checked as channel `mic`, the
    // streamer as sender, BEFORE the conversation CLI. A drop or a hold never reaches it; an allow sends the layer's text.
    // With the log composed, a drop is recorded and a hold parked: its release sends the layer's text to the
    // conversation exactly once (the log runs a path once), a discard never does, and nothing releases on its own.
    // Every sentence is published as `mic.sentence` once its fate is known (memory R2; pinned by
    // server/routes/avatarMicSentence.test.ts). A held sentence's later end is a second event with the same id and
    // `afterHold`. Its text is the WHOLE line he said, sanitised with the persona's markers and cut only at the
    // record's cap (`MIC_RECORD_MAX_CHARS`); the brain's copy is the layer's text, cut at the mic's prompt cap. Two
    // caps, two jobs (pinned by server/routes/avatarMicWhole.test.ts). It reaches no log.
    let spoken = text;
    const layer = deps.securityLayer;
    const markers = layer?.markers?.() ?? [];
    const sentence = { id: randomUUID(), heardAt: Date.now(), personaId: deps.manager?.activeForRoles()?.id };
    const publish = (fate: MicSentenceFate, reason?: string, afterHold?: true, replyIds?: string[]): void => {
      const event: MicSentenceEvent = {
        type: 'mic.sentence', id: sentence.id, ...(sentence.personaId ? { personaId: sentence.personaId } : {}),
        text: sanitizeMicRecord(text, markers), heardAt: sentence.heardAt, at: Date.now(), fate,
        ...(reason ? { reason } : {}), ...(afterHold ? { afterHold } : {}), ...(replyIds?.length ? { replyIds } : {}),
        ...(wake ? { wakeId: wake.id } : {}), ...(contextIds?.length ? { contextIds } : {}), ...(typed ? { typed: true as const } : {}),
      };
      deps.bus.publish(event);
    };
    /** The say ids of this turn's spoken answer, told by the conversation as it speaks: the reply names this sentence by them. */
    const sayIds: string[] = [];
    const link = { onSay: (sayId: string): void => { sayIds.push(sayId); devSay(sayId); } };
    /** A turn's outcome as a fate: a reply, the persona's silence, or a failure (a code, never the error text). Every
     *  outcome carries the ids collected so far: a turn that fails after a phrase was spoken does not unsay it. */
    /** The one call on the conversation: a woken ask carries its context; any other sentence is called as it always was.
     *  A woken ask's turn BEGINS here (allowed at once, or a held line's release), so `wake.turn` is told here, before
     *  the call: the body cue plays as the turn begins, never when the reply lands (pinned by
     *  server/routes/avatarWakeTurn.test.ts). A drop or a discard never gets here, so never tells it. */
    const converse = (line: string, voice: ConverseVoiceOverride | undefined): ReturnType<ConversationService['converse']> => {
      if (wake) deps.bus.publish({ type: 'wake.turn', wakeId: wake.id, ...(sentence.personaId ? { personaId: sentence.personaId } : {}), at: Date.now() });
      if (typed) return deps.conversation!.converse(line, voice, link, wakeTurn, typed);
      return wakeTurn ? deps.conversation!.converse(line, voice, link, wakeTurn) : deps.conversation!.converse(line, voice, link);
    };
    const settled = (r: { ok: boolean; reply?: string; error?: string } | null, afterHold?: true): void => {
      devEmit(turnOutcomeCodes(r));
      if (r?.ok && r.reply) publish('answered', undefined, afterHold, sayIds);
      else publish('unanswered', r?.ok ? 'skipped' : 'failed', afterHold, sayIds);
    };
    // Self-speech (security finding 1): while the mouth speaks, holds queued lines, or ended under
    // SELF_SPEECH_TAIL_MS ago, the text is the companion's own echo as likely as the streamer's words. Refused before the
    // layer and before `converse` (nothing mints a spoken turn from it); the sentence is told `dropped`.
    const mouth = hub.sayBusy();
    if (mouth.speaking || mouth.queued > 0 || (mouth.lastEndedAt !== undefined && Date.now() - mouth.lastEndedAt < SELF_SPEECH_TAIL_MS)) {
      publish('dropped', 'self_speech');
      return reply.status(409).send({ ok: false, error: 'busy', reason: 'self_speech' });
    }
    if (layer) {
      const decision = layer.check({ channel: 'mic', text, sender: { role: 'streamer' }, markers }, layer.config());
      if (decision.kind === 'drop') {
        devEmit(['LAYER_DROPPED']);
        layer.log?.record('mic', { decision, text: sanitizeText(text, markers) });
        publish('dropped', decision.reason);
        return reply.status(403).send({ ok: false, error: 'the security layer set this aside', reason: decision.reason });
      }
      if (decision.kind === 'hold') {
        // No log composed: nothing could review or release the line, so it is never left "held". The dev event names
        // the layer's decision; the sentence ends dropped and the desk is told the truth (pinned by avatarMicComposed).
        if (!layer.log) {
          devEmit(['LAYER_HELD']);
          publish('dropped', 'held_not_parked');
          return reply.status(403).send({ ok: false, error: 'held, but nothing can review it yet: the safety log is not switched on', reason: 'held_not_parked' });
        }
        const voice = req.body?.voice;
        const parked = layer.log?.hold('mic', { decision, text: sanitizeText(decision.text, markers) }, () => {
          void converse(decision.text, voice).then(
            (r) => settled(r, true),
            (err: unknown) => { logger.warn({ err: String(err) }, 'released mic line failed'); devEmit(['LAYER_RELEASE_FAILED']); settled(null, true); },
          );
        }, () => publish('discarded', undefined, true));
        devEmit(['LAYER_HELD']);
        publish('held', decision.reason);
        return reply.status(202).send({ ok: false, held: true, error: 'held for your review', reason: decision.reason, ...(parked ? { id: parked.id } : {}) });
      }
      spoken = decision.text;
      devEmit(['LAYER_ALLOWED']);
    } else devEmit(['LAYER_NOT_COMPOSED']);
    let result: Awaited<ReturnType<ConversationService['converse']>>;
    try {
      result = await converse(spoken, req.body?.voice);
    } catch (err) {
      settled(null);
      throw err;
    }
    settled(result);
    if (!result.ok) {
      // A turn refused before any Brain read it says why, as a closed word the shell maps to its own outcome: the
      // persona is off (the companion said so and how to turn it on), or the seats are still checking in after On.
      const reason = turnRefusalReason(result.error);
      return reply.status(502).send(reason ? { ...result, reason } : result);
    }
    return result;
  });

  // ── Every CLI Nakama runs, role-labeled + metric'd (the Overview "CLIs" panel) ──
  // The MAIN CLI is the Chat helper (labels from the contract's AGENT_ROLE_LABEL); pool roles (conversation, data)
  // each run their own CLI with their own queue so nothing can hold anything else up.
  app.get('/api/clis', async () => {
    const clis = [
      ...(deps.manager?.list() ?? []).map((m) => ({
        personaId: m.persona.id,
        cliId: m.id,
        role: 'main' as const,
        label: AGENT_ROLE_LABEL.chat,
        state: m.state,
        pid: m.pid,
        bytes: m.bytesSeen,
        command: m.persona.cli.command as string | undefined,
        turns: undefined as number | undefined,
        lastMs: undefined as number | undefined,
        avgMs: undefined as number | undefined,
        queued: undefined as number | undefined,
      })),
      ...(deps.cliPool?.list() ?? []).map((c) => ({ ...c, command: undefined as string | undefined })),
    ];
    return { clis };
  });

  // Pre-spawn a role's CLI (e.g. the Studio mic toggling ON warms `conversation`) so the
  // first turn doesn't pay the spawn+boot cost while the user is already talking.
  app.post<{ Body: { role?: string } }>('/api/clis/warm', async (req, reply) => {
    if (!deps.cliPool) return reply.status(503).send({ ok: false, error: 'pool unavailable' });
    const role = (req.body?.role ?? '').trim();
    if (!role) return reply.status(400).send({ ok: false, error: 'role required' });
    deps.cliPool.warm(role);
    return { ok: true };
  });

  // The Data Scientist's rolling Stream Summary artifact (artifacts over relay — other
  // CLIs + the UI read this file; no cross-CLI chat needed for standing knowledge).
  app.get('/api/stream/summary', async (_req, reply) => {
    // The row the daemon saved after checking the data CLI's reply. No file is read.
    if (!deps.streamSummary) return reply.status(503).send({ error: 'unavailable' });
    const row = deps.streamSummary();
    if (!row) return reply.status(404).send({ error: 'no summary yet (first digest runs after an hour of stream activity)' });
    return { summary: `# Stream Summary (rolling)\n\n_Last updated: ${new Date(row.at).toISOString()}_\n\n${row.text.trim()}\n` };
  });

  // Mouth ground-truth: speaking now + queued lines. The Studio conversation mic polls
  // this to reopen EXACTLY when audio ends (accurate echo-suppression, faster turns).
  app.get('/api/avatar/speaking', async () => hub.sayBusy());

  app.get('/api/avatar/idle-thoughts', async () => ({ enabled: deps.thoughts?.isEnabled() ?? false }));
  app.post<{ Body: { on?: boolean } }>('/api/avatar/idle-thoughts', async (req, reply) => {
    if (!deps.thoughts) return reply.status(503).send({ error: 'unavailable' });
    deps.thoughts.setEnabled(!!req.body?.on);
    return { ok: true, enabled: deps.thoughts.isEnabled() };
  });

  // Inject a test alert (follow/sub/raid/…) — published on the bus so the avatar
  // brain reacts exactly as it would to a real Streamer.bot alert. Lets the
  // Studio fire reactions without a live event.
  app.post<{
    Body: {
      kind?: string;
      platform?: string;
      user?: string;
      params?: Record<string, unknown>;
      voice?: { provider?: 'web-speech' | 'local' | 'cloud'; voiceId?: string; rate?: number; pitch?: number; volume?: number; fx?: string };
      /** Contract S1: false = the body plays, no line is spoken (the studio's silent test). */
      speak?: unknown;
    };
  }>('/api/avatar/alert', async (req, reply) => {
    const body = req.body ?? {};
    const kind = (body.kind ?? '').trim();
    if (!kind) return reply.status(400).send({ error: 'missing_kind' });
    if (body.speak !== undefined && typeof body.speak !== 'boolean') return reply.status(400).send({ error: 'invalid_speak' });
    const platform = (['twitch', 'youtube', 'kick'].includes(body.platform ?? '')
      ? body.platform
      : 'twitch') as 'twitch' | 'youtube' | 'kick';
    deps.bus.publish({
      type: 'alert',
      kind,
      platform,
      user: (body.user ?? 'TestViewer').slice(0, 64),
      params: body.params,
      ts: Date.now(),
      test: true,
      voice: body.voice, // Studio preview override (speak in the audition voice); omitted by real alerts
      ...(typeof body.speak === 'boolean' ? { speak: body.speak } : {}),
    });
    return { ok: true };
  });

  // Contract M1: the studio's Roll and Flip test. One maneuver command to every renderer; the engine performs it (or
  // says why not in the studio's readout). Played on command only, never on its own this wave.
  app.post<{ Body: { clip?: unknown } }>('/api/avatar/maneuver', async (req, reply) => {
    const clip = req.body?.clip;
    if (typeof clip !== 'string' || !(MANEUVER_CLIPS as readonly string[]).includes(clip)) {
      return reply.status(400).send({ error: 'invalid_clip', allowed: MANEUVER_CLIPS });
    }
    hub.send({ v: 1, cmd: 'maneuver', clip: clip as ManeuverClip });
    return reply.status(202).send({ ok: true, clip, renderers: hub.rendererCount });
  });

  // ─── Shared asset library (worlds / props / voices) ──────────
  // See packages/daemon/src/avatar/library.ts.

  // 3D worlds the avatar inhabits (geometry + scene.json nav/POI metadata).
  app.get('/api/avatar/library/worlds', async () => ({
    root: libraryRoot(),
    worlds: await listWorlds(),
  }));

  // Interactable props (geometry + prop.json anchors: seat/surface/hold…).
  app.get('/api/avatar/library/props', async () => ({
    root: libraryRoot(),
    props: await listProps(),
  }));


  // Imported voice packs (library/voices/<id>/pack.json) — validated against the voice-pack
  // import contract; `rejected` surfaces packs that failed (e.g. uncleared license).
  app.get('/api/avatar/library/voices', async () => discoverVoicePacks());

  // Stream a library asset (world/prop/HDRI/thumb/companion file) by its rel path.
  app.get<{ Querystring: { rel?: string } }>('/api/avatar/library/asset', async (req, reply) => {
    const rel = req.query?.rel?.trim();
    if (!rel) return reply.status(400).send({ error: 'missing_rel' });
    const target = resolveInLibrary(rel);
    if (!target) return reply.status(400).send({ error: 'path_traversal' });
    return streamFile(req, reply, target, mimeFor(target));
  });
}

/** Content-type for the asset stream (glTF, HDRI, image, JSON…). */
function mimeFor(path: string): string {
  switch (extname(path).toLowerCase()) {
    case '.gltf':
      return 'model/gltf+json';
    case '.glb':
      return 'model/gltf-binary';
    case '.hdr':
      return 'image/vnd.radiance';
    case '.exr':
      return 'image/x-exr';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.json':
      return 'application/json';
    default:
      return 'application/octet-stream';
  }
}
