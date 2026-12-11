import type { FastifyInstance } from 'fastify';
import { PAGE_LATENCY_METRICS, VoiceService } from '../../voice/service.js';
import type { SpokenHistory } from '../../voice/spokenHistory.js';
import { SPOKEN_UTTERANCES_ROUTE } from '../../voice/utterance.js';
import type { AvatarHub } from '../../avatar/hub.js';
import type { SettingsStore } from '../../settings/store.js';
import { isVoiceOutput, VOICE_OUTPUT_ROUTE, VOICE_OUTPUT_EVENTS } from '../../voice/controlOutput.js';
import { voiceControlRoutes } from '../../voice/controlModule.js';
import { MIC_EVENT_ROUTE, MIC_SENTENCE, micEventBudget, parseMicEvent } from '../../voice/micEvents.js';
import { MIC_WANTED_EVENTS, MIC_WANTED_ROUTE, MicWanted, parseMicWantedBody } from '../../voice/micWanted.js';
import { logger } from '../../core/logger.js';
import type { DevEventCode } from '@nakama/contracts/devEvents';
import { VOICE_INSTALL_ROUTE, VOICE_NOT_INSTALLED_ACTION, VOICE_NOT_INSTALLED_REASON, type MicEventLine, type MicRefusal } from '@nakama/contracts/voice';

/**
 * The page-side failure points the page already tells the daemon through its mic events (never a transcript): a mic
 * closed because the speech connection was lost or the status could not be read, a player suspended by the browser
 * or timed out connecting. Each lights its registry point as a dev event; every other line is no failure (null).
 */
export function micDevCode(line: MicEventLine): DevEventCode | null {
  if (line.evt === 'mic.closed') return line.why === 'speech-lost' ? 'MIC_STOPPED' : line.why === 'status' ? 'TALK_STATUS_UNKNOWN' : null;
  if (line.evt === 'speech.lost') return line.why === 'suspended' ? 'AUDIO_SUSPENDED' : line.why === 'timeout' ? 'VOICE_CONNECT_SLOW' : null;
  return null;
}

/** Same root local-control guard as voice sessions. Snapshot and updates share one ordered socket. */
export async function voiceOutputRoutes(app: FastifyInstance, hub: AvatarHub, settings: SettingsStore, service?: VoiceService): Promise<void> {
  if (service) await voiceControlRoutes(app, hub, settings, service);
  hub.setAudioOutput(settings.voiceOutput());
  app.get(VOICE_OUTPUT_ROUTE, async () => hub.outputSnapshot());
  app.put<{ Body: { choice?: unknown } }>(VOICE_OUTPUT_ROUTE, async (req, reply) => {
    if (!isVoiceOutput(req.body?.choice)) return reply.code(400).send({ error: 'Choose Here, Through OBS or Both' });
    await settings.setVoiceOutput(req.body.choice);
    hub.setAudioOutput(settings.voiceOutput());
    return hub.outputSnapshot();
  });
  app.get(VOICE_OUTPUT_EVENTS, { websocket: true }, socket => {
    const unsubscribe = hub.subscribeOutput(state => {
      if (socket.readyState !== 1) return;
      if (socket.bufferedAmount > 64_000) { socket.close(1013, 'Voice control client too slow'); return; }
      socket.send(JSON.stringify(state));
    });
    socket.on('close', unsubscribe);
    socket.on('error', () => { unsubscribe(); socket.close(); });
  });
}
interface VoiceRouteDeps { service?: VoiceService; spoken?: SpokenHistory; micWanted?: MicWanted }
export async function voiceRoutes(app: FastifyInstance, deps: VoiceRouteDeps = {}): Promise<void> {
  const service = deps.service ?? new VoiceService();
  app.addHook('onClose', () => service.stop());
  const { spoken } = deps;
  if (spoken) app.get<{ Querystring: { limit?: string | string[] } }>(SPOKEN_UTTERANCES_ROUTE, async (req, reply) => {
    const { limit } = req.query;
    if (limit === undefined) return { utterances: spoken.recent() };
    if (typeof limit !== 'string' || !/^[1-9]\d*$/.test(limit)) return reply.code(400).send({ error: 'Invalid limit' });
    return { utterances: spoken.recent(Number(limit)) };
  });
  // The one-button voice install. GET is the "voice is installed" fact with the install's
  // progress and size; POST starts it, retries it after a failure, or joins the running one, and answers at once with
  // the snapshot (the install runs beside the app). POST is a panel write by the default (server/panelProof.ts).
  app.get(VOICE_INSTALL_ROUTE, async () => service.installSnapshot());
  app.post(VOICE_INSTALL_ROUTE, async () => {
    void service.installVoice();
    return service.installSnapshot();
  });
  app.get('/api/voice/catalog', async (_req, reply) => {
    try { return await service.catalog(); }
    catch (error) { return reply.code(503).send({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.post<{ Body: { run?: string; step?: string; startEpochMs?: number; durationMs?: number } }>('/api/voice/timing', async (req, reply) => {
    const { run, step, startEpochMs, durationMs } = req.body ?? {};
    if (typeof run !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(run) ||
        !(PAGE_LATENCY_METRICS as readonly string[]).includes(step || '') ||
        !Number.isFinite(startEpochMs) || !Number.isFinite(durationMs) || durationMs! < 0 || durationMs! > 600000) return reply.code(400).send({ error: 'Invalid voice timing' });
    // Ruling V-T: a recurring latency, onto the shared LatencyTracker (state.latency in /api/avatar/diagnostics).
    if (!service.recordLatency(step!, durationMs!)) return reply.code(400).send({ error: 'Invalid voice timing' });
    return { ok: true };
  });
  // The page-side mic's state changes, one frozen log line each: never a transcript, never free text.
  // Accepted lines are capped (micEventBudget); a refusal streak writes one warning, not one per request.
  const admit = micEventBudget();
  let capped = false;
  app.post(MIC_EVENT_ROUTE, async (req, reply) => {
    const line = parseMicEvent(req.body);
    if (!line) return reply.code(400).send({ error: 'Invalid mic event' });
    if (!admit()) {
      if (!capped) { capped = true; logger.warn({ route: MIC_EVENT_ROUTE }, 'Mic events over their burst cap; later lines are dropped until it refills.'); service.devNote('MIC_EVENTS_CAPPED'); }
      return reply.code(429).send({ error: 'Too many mic events' });
    }
    capped = false;
    logger.info(line, MIC_SENTENCE[line.evt]);
    const told = micDevCode(line);
    if (told) service.devNote(told);
    return { ok: true };
  });
  // The mic's wanted state: the tray sets it, the page obeys it and reports its own. The PUT is a
  // panel write by the default (server/panelProof.ts); the read and the socket carry one bit and stay open.
  const micWanted = deps.micWanted ?? new MicWanted();
  app.get(MIC_WANTED_ROUTE, async () => micWanted.snapshot());
  app.put(MIC_WANTED_ROUTE, async (req, reply) => {
    const body = parseMicWantedBody(req.body);
    if (!body) return reply.code(400).send({ error: 'Send { on: true | false }' });
    // The mic rule: no mic while there is no voice engine to hear it. Off is always allowed.
    if (body.on && !(await service.installSnapshot()).installed) {
      logger.info({ evt: 'mic.wanted', on: true, refused: 'voice-not-installed' }, 'The mic was asked on, but the voice engine is not installed.');
      const refusal: MicRefusal = { error: VOICE_NOT_INSTALLED_REASON, action: VOICE_NOT_INSTALLED_ACTION, installed: false };
      return reply.code(409).send(refusal);
    }
    const { state, changed } = micWanted.set(body);
    if (changed) logger.info({ evt: 'mic.wanted', on: state.on, by: body.origin ? 'page' : 'tray' }, state.on ? 'The mic was asked on.' : 'The mic was asked off.');
    return state;
  });
  app.get(MIC_WANTED_EVENTS, { websocket: true }, socket => {
    const send = (state: object) => {
      if (socket.readyState !== 1) return;
      if (socket.bufferedAmount > 64_000) { socket.close(1013, 'Mic state client too slow'); return; }
      socket.send(JSON.stringify(state));
    };
    const unsubscribe = micWanted.subscribe(send);
    socket.on('close', unsubscribe);
    socket.on('error', () => { unsubscribe(); socket.close(); });
    send(micWanted.snapshot());
  });
  app.get('/api/voice/session', { websocket: true }, socket => {
    let owner: string;
    try { owner = service.open(); } catch { service.devNote('VOICE_OFF'); socket.close(1008, 'Voice is off'); return; }
    const unsubscribeOff = service.onOff(() => socket.close(1000, 'Voice is off'));
    let highest = 0;
    const send = (value: object) => {
      if (socket.readyState !== 1) throw new Error('Voice playback session closed');
      if (socket.bufferedAmount > 2_000_000) { service.devNote('VOICE_CLIENT_SLOW'); socket.close(1013, 'Voice client too slow'); throw new Error('Voice client too slow'); }
      socket.send(JSON.stringify(value));
    };
    socket.on('close', () => { unsubscribeOff(); void service.close(owner).catch(error => app.log.error(error)); });
    socket.on('error', () => { socket.close(); });
    socket.on('message', raw => {
      let request: { id: number; method: string; text?: string; voice?: string; fallback?: string; sayId?: unknown; kind?: string; streamId?: string; pcm?: string; final?: boolean };
      try {
        if (raw.toString().length > 1_400_000) throw new Error('Voice request too large');
        request = JSON.parse(raw.toString());
        if (!Number.isSafeInteger(request.id) || request.id <= highest || request.id > 1_000_000) throw new Error('Invalid voice request identity');
        highest = request.id;
      } catch { service.devNote('VOICE_BAD_REQUEST'); socket.close(1008, 'Invalid voice request'); return; }
      void (async () => {
        try {
          let result: unknown;
          if (request.method === 'warm' && ['pocket', 'nemotron'].includes(request.kind || '')) result = await service.warm(owner, request.kind as 'pocket' | 'nemotron');
          else if (request.method === 'synth') result = await service.synth(owner, request.text!, request.voice!, packet => send({ id: request.id, event: 'audio', packet }), request.fallback, request.sayId);
          else if (request.method === 'transcribe' && typeof request.streamId === 'string' && typeof request.pcm === 'string' && typeof request.final === 'boolean') result = await service.transcribe(owner, request.streamId, request.pcm, request.final);
          else throw new Error('Unsupported voice request');
          send({ id: request.id, result });
        } catch (error) {
          if (socket.readyState === 1) send({ id: request.id, error: error instanceof Error ? error.message : String(error) });
        }
      })();
    });
  });
}
