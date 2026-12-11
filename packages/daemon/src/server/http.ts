import type { CliCanary } from '../cli/canary.js';
import type { BrainSwitch } from '../cli/brainSwitch.js';
import { canaryRoutes } from './routes/canary.js';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import type { ChatStore } from '../stream/chat/store.js';
import type { ChatDispatcher } from '../stream/chat/dispatcher.js';
import type { EventBus } from '../core/eventBus.js';
import type { PersonaManager } from '../personas/manager.js';
import type { PersonaStore } from '../personas/store.js';
import { logger } from '../core/logger.js';
import { DAEMON_VERSION } from '../version.js';
import { installLocalControlGuard } from './localControl.js';
import { installPanelProof } from './panelProof.js';
import { chatRoutes } from './routes/chat.js';
import type { ModerationGate } from '../security/moderation/gate.js';
import { moderationRoutes, type ModerationRouteDeps } from './routes/moderation.js';
import type { AlertRing } from '../stream/alerts/ring.js';
import { alertsRoutes } from './routes/alerts.js';
import { platformsRoutes, type PlatformsRouteDeps } from './routes/platforms.js';
import { cliRoutes } from './routes/cli.js';
import { companionRefusal, effectiveBrain, type CompanionCliDetector } from '../cli/companion.js';
import { readStreamFacts } from '../settings/facts.js';
import { healthRoute } from './routes/health.js';
import { lifecycleRoutes } from './routes/lifecycle.js';
import { claudeMdRoutes } from './routes/claudemd.js';
import { personasRoutes } from './routes/personas.js';
import { ptyRoutes } from './routes/pty.js';
import { avatarRoutes, type MicSecurityLayer } from './routes/avatar.js';
import { check } from '../security/layer/check.js';
import type { SecurityLayerDeps } from '../security/layer/log.js';
import { securityRoutes } from './routes/security.js';
import { repliesRoutes } from './routes/replies.js';
import { settingsRoutes } from './routes/settings.js';
import { entitlementRoutes } from './routes/entitlement.js';
import { voiceRoutes } from './routes/voice.js';
import { shutdownRoute } from './routes/shutdown.js';
import { overlayRoutes } from './routes/overlays.js';
import { testPersonaRoutes } from './routes/testPersona.js';
import { thoughtBatchRoutes, type ThoughtBatchRouteDeps } from './routes/thoughtBatch.js';
import { wsRoutes } from './ws.js';
import { pluginRoutes, type PluginDoorDeps } from './routes/plugins.js';
import type { SettingsStore } from '../settings/store.js';
import type { AvatarHub } from '../avatar/hub.js';
import type { ThoughtDirector } from '../avatar/thoughtDirector.js';
import type { ConversationService } from '../avatar/conversation.js';
import type { PersonaWarmupState } from '../personas/warmup.js';
import type { CliPool } from '../avatar/cliPool.js';
import type { EntitlementStore } from '../entitlement/store.js';
import type { VoiceService } from '../voice/service.js';
import type { VoiceTurnDev } from '../diagnostics/devEvents/voiceTurn.js';
import type { SpokenHistory } from '../voice/spokenHistory.js';
import type { ProfileService } from '../settings/profileService.js';
import { profileRoutes } from './routes/profile.js';
import { normalizeProfile } from '../settings/profile.js';
import { onboardingRoutes } from './routes/onboarding.js';
import { showInBubble } from '../brain/agents/day.js';
import { activePersona } from '../personas/activePersona.js';
import { brainReader } from '../onboarding/arrival.js';
import { speciesRoutes } from './routes/species.js';
import { diagnosticsLoadRoutes } from './routes/diagnosticsLoad.js';
import { diagnosticsToolGuardRoutes } from './routes/diagnosticsToolGuard.js';
import { toolGuardLedger } from '../diagnostics/toolGuard.js';
import type { LoadTimeline } from '../diagnostics/loadTimeline.js';
import { streamerSetupRoutes, type SetupSb } from './routes/streamerSetup.js';
import { logsRoutes } from './routes/logs.js';
import type { AvatarCommand } from '../avatar/types.js';
import type { ObsSetupDeps } from '../stream/obs/obsSetup.js';
import type { ObsScenes } from '../stream/obs/sceneSubscription.js';
import { obsScenesRoutes } from './routes/obsScenes.js';
import { brainRoutes } from './routes/brain.js';
import type { BrainBus } from '../brain/bus.js';
import type { CompanionBody } from '../avatar/body.js';
import { memoryRoutes, type MemoryRouteDeps } from './routes/memory.js';
import { knowledgeRoutes, type KnowledgeRouteDeps } from './routes/knowledge.js';
import { notebookRoutes } from './routes/notebook.js';
import { secondBrainRoutes, type SecondBrainRouteDeps } from './routes/secondBrain.js';
import type { Notebook } from '../memory/notebook/index.js';
import { screenshotRoutes, type ScreenshotRouteDeps } from './routes/screenshots.js';
import { recordRoutes, type RecordRouteDeps } from './routes/record.js';
import { agentsRoutes, type AgentsRouteDeps } from './routes/agents.js';
import { wellbeingRoutes, type WellbeingRouteDeps } from './routes/wellbeing.js';
import { normalizeCompanionPrefs, type CompanionPreferences } from '../settings/companionPrefs.js';
import type { SessionEnergy } from '../settings/sessionEnergy.js';
import type { SessionDistance } from '../settings/sessionDistance.js';
import type { SettingsRouteDeps } from './routes/settings.js';

export interface HttpServerOptions {
  moderationGate: ModerationGate;
  moderationRead?: Pick<ModerationRouteDeps, 'unprovenAttempts' | 'readActions'>;
  alertRing: AlertRing;
  platformsRead: PlatformsRouteDeps['sb'];
  knowledge?: KnowledgeRouteDeps;
  /** The companion's notebook, for the Memory section's Notebook page (`/api/notebook`); omitted = no notebook routes. */
  notebook?: Pick<Notebook, 'owner'>;
  /** The second brain: the notes index's reads, its rebuild and the user's reset (`/api/second-brain`); omitted = none. */
  secondBrain?: SecondBrainRouteDeps;
  /** The OBS screenshots' folder, counts, keep setting and Open folder; omitted = no /api/screenshots. */
  screenshots?: ScreenshotRouteDeps;
  /** The Memory section's reads of the memory store; omitted = no /api/record. */
  record?: RecordRouteDeps;
  canary?: CliCanary;
  /** Settings companion-CLI picker (detected CLIs, the saved choice). */
  companionCli?: CompanionCliDetector;
  /** The live swap onto a saved companion-CLI choice (relaunch, then the self-check). */
  brainSwitch?: BrainSwitch;
  host: string;
  port: number;
  sbConnected: () => boolean;
  sbState: () => 'connected' | 'disconnected' | 'reconnecting';
  personas: PersonaStore;
  manager: PersonaManager;
  /** The session transcript: the lifecycle route names its open file (personas/sessionTranscript). */
  sessionTranscript?: { pathFor(personaId: string): string | null };
  /** The warm-up at persona On: told when one comes on, read for a panel's hello. */
  warmup?: { cameOn: (id: string) => void; snapshot: () => PersonaWarmupState[] };
  chat: ChatStore;
  dispatcher: ChatDispatcher;
  bus: EventBus;
  /** Cleanup hook for POST /api/shutdown. */
  beforeShutdown: () => void | Promise<void>;
  /** Used to resolve persona dirs for CLAUDE.md path. */
  personasDir: string;
  /** Settings persistence + live-apply for the Settings page. */
  settings: SettingsStore;
  /** The companion prefs a renderer is greeted with: the saved ones with the session's energy laid over them
   *  (`settings/sessionEnergy.ts`). Absent: the saved ones. */
  companionPrefs?: () => CompanionPreferences;
  /** The session's energy, for the Settings routes: a save of the saved energy gives the word back to it, and its
   *  changes reach every page as `companion.live` (the one live path, energy display syncs). */
  sessionEnergy?: Pick<SessionEnergy, 'set' | 'current' | 'onChange'>;
  /** The distance the body is at, for the Settings routes' `live.distance` (the distance axis). */
  sessionDistance?: Pick<SessionDistance, 'current' | 'onChange'>;
  /** The range in force and what the companion can reach, for the Settings routes' `live`. */
  sessionRange?: SettingsRouteDeps['sessionRange'];
  reach?: SettingsRouteDeps['reach'];
  applySbConnection: (cfg: { url: string; password: string; reconnectIntervalMs: number }) => void;
  /** Avatar control channel hub (renderers connect; Studio/brain send commands). */
  avatarHub: AvatarHub;
  /** Extra greetings for a newly connected renderer (avatar route). */
  avatarGreetings?: () => AvatarCommand[];
  /** The streamer setup's view of the Streamer.bot client (state, last error, address). */
  sbSeen?: () => SetupSb;
  /** The read-only OBS check and its connection (stream/obs/obsSetup.ts). */
  obs?: ObsSetupDeps;
  obsScenes?: ObsScenes;
  /** The seats locked now by their connector's health (plugins/connectors/health.ts), for the Spellbook route. */
  connectorLocks?: () => Readonly<Record<string, string>>;
  /** Idle "random thoughts" director (toggled from the Studio). */
  thoughtDirector: ThoughtDirector;
  /** Spoken streamer↔co-host conversation (mic → conversation CLI → TTS). */
  conversation: ConversationService;
  /** The companion's body: with it, the skill book's capabilities view and the stand-in brain's door are served. */
  companionBody?: CompanionBody;
  /** The brain bus: the persona load state (`GET /api/brain/load`). */
  brainBus?: BrainBus;
  /** The voice's part of the spool-up, for `GET /api/brain/load` (brain/voiceFirstLine). */
  brainVoice?: () => import('@nakama/contracts/brain').VoiceSpool;
  /** The Brain's brief flag, for `GET /api/brain/brief` (avatar/briefFlag). */
  brainBrief?: () => import('@nakama/contracts/brain').BrainBrief;
  /** Role-specialized CLI pool (the manager pattern) — /api/clis + warm-up. */
  cliPool: CliPool;
  /** `<dataDir>/stream` — the Data Scientist's rolling SUMMARY.md artifact. */
  streamDir: string;
  /** The running session's newest stream summary, from the memory store (absent when the store is off). */
  streamSummary?: () => { text: string; at: number } | null;
  /** Local-first entitlement (tier + Pro trial) for the voice/feature gates. */
  entitlement: EntitlementStore;
  /** Shared-library workers, started on the first voice request. */
  voiceService?: VoiceService;
  /** The phrases heard, for a page that reloads; omitted = no /api/voice/utterances. */
  spokenHistory?: SpokenHistory;
  /** The profile and its module set (Settings and the tray); omitted = no /api/profile. */
  profile?: ProfileService;
  /** The user's own settings: every persona's brief follows a change of the name or the facts, and the default
   *  persona is served resolved. Omitted = no /api/settings/user-name or /api/settings/default-persona. */
  user?: SettingsRouteDeps['user'];
  /** Whether the OBS overlay module runs; omitted = the overlay pages are always served. */
  overlayActive?: () => boolean;
  /** The stretch nudger (the desktop shell's idle-time samples); omitted = no /api/wellbeing. */
  wellbeing?: WellbeingRouteDeps;
  /** The agent roles' token economy (Settings → Brain); omitted = no /api/agents. */
  agents?: AgentsRouteDeps;
  /** The second brain (the Memories page, read-only); omitted = no /api/memory. */
  memory?: MemoryRouteDeps;
  /** The load timeline (LT1); omitted = no /api/diagnostics/load. */
  loadTimeline?: LoadTimeline;
  /** Voice-in dev events (the dev flag only); omitted = the spoken-turn route emits none. */
  devVoice?: VoiceTurnDev;
  /** The security layer's one log and one config getter (`server/securityLayer.ts` `composeSecurityLayer`, made once in
   *  index.ts): the mic parks its holds in it and Settings → Safety lists, releases and discards from it. Omitted = the
   *  Safety routes answer inactive and a mic hold is refused `held_not_parked`. */
  securityLayer?: SecurityLayerDeps;
  /** Idle thought cues written by the persona's data seat (`POST /api/personas/:id/thoughts`); omitted = no route. */
  thoughtBatch?: Omit<ThoughtBatchRouteDeps, 'store'>;
  /** The launch secret's 32 bytes (`takeModerationSecret`): with it the panel proof is on (`panelProof.ts`); absent = off. */
  panelSecret?: Uint8Array;
  /** The plugin door's store and connect.md path; omitted = an in-memory door. */
  pluginDoor?: PluginDoorDeps;
}

import { CONTROL_BODY_LIMIT_BYTES } from './controlBodyLimit.js';
/** What a refused request's log line says in place of a path no route matched. */
export const UNMATCHED_ROUTE = 'unmatched';

export async function buildServer(opts: HttpServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: CONTROL_BODY_LIMIT_BYTES,
    loggerInstance: logger as unknown as FastifyInstance['log'],
    // The panel polls several routes a second: two lines for every request was 99.7% of a session's log.
    disableRequestLogging: true,
  });

  // What the log keeps of a request: one line when it was refused or failed. The route is the registered template
  // (`/api/personas/:id`), or one fixed word when nothing matched: never the URL, whose path and query can carry any text.
  app.addHook('onResponse', async (req, reply) => {
    if (reply.statusCode < 400) return;
    const route = (!req.is404 && req.routeOptions.url) || UNMATCHED_ROUTE;
    logger.info(
      { evt: 'http.refused', method: req.method, route, status: reply.statusCode, ms: Math.round(reply.elapsedTime) },
      'request refused',
    );
  });

  installLocalControlGuard(app, { host: opts.host, port: opts.port, panelPort: opts.settings.get().panelPort });
  await app.register(websocket);
  installPanelProof(app, opts.panelSecret);

  // Tolerate an empty body on `application/json` POSTs (e.g. POST /api/entitlement/trial
  // takes no body). Default Fastify 500s on empty-but-typed bodies; treat them as `{}` so
  // a bodyless action call still reaches its handler. Handlers validate required fields.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = (body as string).trim();
    if (text === '') return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      e.statusCode = 400;
      done(e, undefined);
    }
  });

  app.addHook('onRequest', async (req) => {
    if (req.url === '/api/health') return;
    logger.debug({ method: req.method, url: req.url }, 'request');
  });

  app.setErrorHandler((err: FastifyError, _req, reply) => {
    // Honor a client-error status (e.g. malformed JSON body → 400) when the error
    // carries one; otherwise it's a genuine server fault → 500.
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status >= 500) logger.error({ err }, 'unhandled route error');
    else logger.warn({ err: { message: err.message, statusCode: status } }, 'client request error');
    void reply.status(status).send({ error: status >= 500 ? 'internal_error' : 'bad_request', message: err.message });
  });

  await healthRoute(app, {
    sbConnected: opts.sbConnected,
    sbState: opts.sbState,
    personas: opts.personas,
    manager: opts.manager,
  });
  await personasRoutes(app, { store: opts.personas, manager: opts.manager, onCameOn: opts.warmup && ((id) => opts.warmup!.cameOn(id)),
    // The checklist's facts (Nakama ships no starter persona): the start gate's words, the voice install, the streamer fact.
    readiness: { personasDir: opts.personasDir,
      brainRefusal: async (persona) => opts.companionCli
        ? companionRefusal(effectiveBrain(persona, opts.settings.get().companionCli), persona.cli.command, await opts.companionCli.current())?.message ?? null
        : null,
      voiceInstalled: async () => (await opts.voiceService?.installSnapshot())?.installed ?? false,
      streamer: () => readStreamFacts(opts.settings.get()).streamerSetUp } });
  await claudeMdRoutes(app, { store: opts.personas, personasDir: opts.personasDir });
  await testPersonaRoutes(app, { manager: opts.manager, bus: opts.bus });
  if (opts.thoughtBatch) await thoughtBatchRoutes(app, { store: opts.personas, ...opts.thoughtBatch });
  await lifecycleRoutes(app, { manager: opts.manager, store: opts.personas, sessionTranscript: opts.sessionTranscript });
  await cliRoutes(app, opts.companionCli ? { companion: { detector: opts.companionCli, settings: opts.settings, swap: opts.brainSwitch && ((options) => opts.brainSwitch!.swap(options)) } } : {});
  await chatRoutes(app, { store: opts.chat, bus: opts.bus });
  await moderationRoutes(app, { gate: opts.moderationGate, ...opts.moderationRead });
  await alertsRoutes(app, { ring: opts.alertRing });
  await platformsRoutes(app, { sb: opts.platformsRead });
  if (opts.canary) await canaryRoutes(app, { canary: opts.canary, manager: opts.manager, store: opts.chat, bus: opts.bus, redetect: opts.companionCli && (() => opts.companionCli!.refresh()) });
  await repliesRoutes(app, { dispatcher: opts.dispatcher });
  await securityRoutes(app, { settings: opts.settings, ...(opts.securityLayer ? { log: opts.securityLayer.log } : {}) });
  await settingsRoutes(app, {
    bus: opts.bus,
    settings: opts.settings,
    dispatcher: opts.dispatcher,
    applySbConnection: opts.applySbConnection,
    sbState: opts.sbState,
    ...(opts.sessionEnergy ? { sessionEnergy: opts.sessionEnergy } : {}),
    // The Studio's Any (B3) asks the body through its one energy door, stamped as the panel's own tool, never the brain.
    ...(opts.companionBody ? { bodyEnergy: (name: string) => { opts.companionBody!.move({ field: 'energy', name }, 'tool'); } } : {}),
    ...(opts.sessionDistance ? { sessionDistance: opts.sessionDistance } : {}),
    ...(opts.sessionRange ? { sessionRange: opts.sessionRange } : {}),
    ...(opts.reach ? { reach: opts.reach } : {}),
    // The three facts through the settings API: the module set follows at once.
    ...(opts.profile ? { facts: { set: (raw: unknown) => opts.profile!.setFacts(raw) } } : {}),
    ...(opts.user ? { user: opts.user } : {}),
  });
  await entitlementRoutes(app, { entitlement: opts.entitlement });
  await voiceRoutes(app, { service: opts.voiceService, spoken: opts.spokenHistory });
  await shutdownRoute(app, { beforeExit: opts.beforeShutdown });
  if (opts.profile) await profileRoutes(app, { profile: opts.profile });
  await onboardingRoutes(app, { settings: opts.settings, profile: opts.profile,
    brain: brainReader({ detector: opts.companionCli, settings: () => opts.settings.get(), rows: () => opts.cliPool.list() }),
    companionName: async () => { const p = activePersona(opts.manager.list()); return p ? p.displayName || p.name : null; },
    say: (text) => showInBubble((cmd) => opts.avatarHub.send(cmd), text) });
  await speciesRoutes(app, { settings: opts.settings, bus: opts.bus, locks: opts.connectorLocks });
  await pluginRoutes(app, { ...(opts.pluginDoor ? { door: opts.pluginDoor } : {}), personas: opts.personas, manager: opts.manager, port: opts.port });
  if (opts.memory) await memoryRoutes(app, opts.memory);
  if (opts.knowledge) await knowledgeRoutes(app, opts.knowledge);
  if (opts.notebook) await notebookRoutes(app, opts.notebook);
  if (opts.secondBrain) await secondBrainRoutes(app, opts.secondBrain);
  if (opts.screenshots) await screenshotRoutes(app, opts.screenshots);
  if (opts.record) await recordRoutes(app, opts.record);
  if (opts.loadTimeline) await diagnosticsLoadRoutes(app, { timeline: opts.loadTimeline });
  await logsRoutes(app, { secretValues: () => opts.settings.sbPassword?.().secretValues() ?? [], ...(opts.loadTimeline ? { timeline: () => opts.loadTimeline!.snapshot() } : {}), onError: (err) => logger.warn({ err: String(err) }, 'bug report not written') });
  // The tool guard's counts (how often a record check stopped a CLI or a turn), from the daemon's one ledger.
  await diagnosticsToolGuardRoutes(app, { ledger: toolGuardLedger });
  if (opts.agents) await agentsRoutes(app, opts.agents);
  if (opts.wellbeing) await wellbeingRoutes(app, opts.wellbeing);
  if (opts.sbSeen) await streamerSetupRoutes(app, { settings: opts.settings, sb: opts.sbSeen, hub: opts.avatarHub, bus: opts.bus, obs: opts.obs });
  if (opts.obsScenes) await obsScenesRoutes(app, { scenes: opts.obsScenes, settings: opts.settings });
  if (opts.companionBody) await brainRoutes(app, { conversation: opts.conversation, body: opts.companionBody, ...(opts.brainBus ? { bus: opts.brainBus } : {}), ...(opts.brainVoice ? { voice: opts.brainVoice } : {}), ...(opts.brainBrief ? { brief: opts.brainBrief } : {}) });
  await overlayRoutes(app, undefined, opts.overlayActive);
  await avatarRoutes(app, {
    hub: opts.avatarHub,
    greetings: opts.avatarGreetings,
    store: opts.personas,
    bus: opts.bus,
    thoughts: opts.thoughtDirector,
    conversation: opts.conversation,
    cliPool: opts.cliPool,
    streamDir: opts.streamDir,
    ...(opts.streamSummary ? { streamSummary: opts.streamSummary } : {}),
    manager: opts.manager,
    companionPrefs: opts.companionPrefs ?? (() => normalizeCompanionPrefs(opts.settings.get().companion)),
    profile: () => normalizeProfile(opts.settings.get().profile),
    ...(opts.devVoice ? { devVoice: opts.devVoice } : {}),
    securityLayer: micSecurityLayer(opts.settings, opts.cliPool, opts.securityLayer),
  });
  await ptyRoutes(app, { manager: opts.manager, roleTerminal: (id) => opts.cliPool.terminal(id) });
  await wsRoutes(
    app,
    {
      settings: opts.settings,
      bus: opts.bus,
      manager: opts.manager,
      warmups: opts.warmup && (() => opts.warmup!.snapshot()),
      sbConnected: opts.sbConnected,
      sbState: opts.sbState,
    },
    DAEMON_VERSION,
  );

  return app;
}

/**
 * The mic's security layer (B1), composed from the layer's own pieces and nothing new: the layer's one `check`
 * (`security/layer/check.ts`, the module the chat dispatcher's `evaluate` lives in), the settings store's
 * `securityLayer()` read on every turn (a save in Settings is followed mid-session), and the conversation persona's
 * reply markers from the pool, the same source the conversation's own turn sanitises with. With the daemon's composed
 * layer (`composed`, the same value the chat dispatcher and the Streamer.bot client hold) the mic reads ITS config getter
 * and records drops and parks holds in ITS one log (`securityLayerComposed.test.ts`). Without one, the store is read
 * directly and no log exists: a drop is answered 403 and a hold, with nowhere to park it, is refused 403
 * `held_not_parked` (`avatarMicComposed.test.ts`).
 */
function micSecurityLayer(settings: Pick<SettingsStore, 'securityLayer'>, pool: Pick<CliPool, 'responseMarkers'>, composed?: SecurityLayerDeps): MicSecurityLayer {
  return {
    check,
    config: composed?.config ?? (() => settings.securityLayer()),
    ...(composed ? { log: composed.log } : {}),
    markers: () => {
      const m = pool.responseMarkers?.();
      return m ? [m.open, m.close, m.skip] : [];
    },
  };
}

