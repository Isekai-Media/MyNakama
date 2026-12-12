import { CliCanary } from './cli/canary.js';
import { openKnowledgeRoot } from './memory/knowledge/open.js';
import { BrainSwitch } from './cli/brainSwitch.js';
import { killPersonaProcess } from './cli/providers/turnSession.js';
import { runSelfCheck } from './server/routes/canary.js';
import { companionGate, companionLaunch, CompanionCliDetector, effectiveBrain } from './cli/companion.js';
import { ConversationCatalog } from './cli/conversationCatalog.js';
import { CLI_ADAPTERS } from './cli/adapters.js';
import { preferInstall } from './cli/path.js';
import { adoptShellPath } from './cli/shellPath.js';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { providerFor } from './cli/providers/registry.js';
import { claudeProvider } from './cli/providers/claude/index.js';
import { SPELLBOOK_SKILLS_DIR, skillChapters, skillFolderOf, spellbookBrief, writeSkillFolders } from './brain/spellbookSkills.js';
import { buildSpellbook, SPELL_SURFACE } from './brain/spellbook.js';
import { loadSettings } from './settings/load.js';
import { SettingsStore } from './settings/store.js';
import { fillerAcksOn } from './settings/fillerAcks.js';
import { logger } from './core/logger.js';
import { buildServer } from './server/http.js';
import { composeSecurityLayer } from './server/securityLayer.js';
import { AlertRing } from './stream/alerts/ring.js';
import { LoadTimeline } from './diagnostics/loadTimeline.js';
import { runId, stepTimer } from './diagnostics/stepTimer.js';
import { loadTimelinePath, readSavedTimeline, timelineSaver, type TimelineSaver } from './diagnostics/loadTimelineFile.js';
import { attachToolGuardFile, toolGuardLedger } from './diagnostics/toolGuard.js';
import { installShutdownHandlers } from './server/lifecycle.js';
import { DAEMON_VERSION } from './version.js';
import { PersonaStore } from './personas/store.js';
import { migrateRetiredVoices } from './personas/retiredVoice.js';
import { PersonaManager } from './personas/manager.js';
import { SessionTranscript } from './personas/sessionTranscript.js';
import { EventBus } from './core/eventBus.js';
import { ChatStore } from './stream/chat/store.js';
import { ChatDispatcher } from './stream/chat/dispatcher.js';
import { ChatBriefs } from './stream/chat/chatBriefs.js';
import { chatEventAnswer, chatRequestHandler, chatRoleTurn } from './stream/chat/chatTurns.js';
import { ChatReports } from './stream/chat/chatReports.js';
import { LINK_REFUSED_LINE } from './stream/chat/linkStrikes.js';
import { LinkRefusalTurn } from './stream/chat/linkRefusal.js';
import { StreamerFirstGate } from './stream/chat/streamerFirst.js';
import { viewerHistoryLead } from './memory/record/viewerThread.js';
import { triggerMatch } from './stream/chat/filter.js';
import { SbClient } from './stream/streamerBot/client.js';
import { StreamSessions } from './memory/record/session.js';
import { startRecording } from './memory/record/recorder.js';
import { createSecondBrain } from './memory/secondBrain/index.js';
import { DATA_VOICE_ROLE, dataVoiceSubmit } from './memory/secondBrain/jobs.js';
import { chatBook, helperBookBrief } from './memory/secondBrain/books.js';
import { DIGEST_MAX_CHARS, NOTES_CONFIRM_CALL, NOTES_JOB_CALL, NOTES_LEARN_CALL } from '@nakama/contracts/secondBrain';
import { readDataCliTimers } from '@nakama/contracts/settings';
import { writeStreamPage } from './memory/record/pages.js';
import { wakeNamesOf } from './memory/record/heardAfterWake.js';
import { MarkKeeper } from './memory/record/moderationMarks.js';
import { heardSaving, memoryFilePath, memorySaving, recordStore } from './memory/record/location.js';
import { ViewerStore } from './memory/viewers/store.js';
import { AvatarHub } from './avatar/hub.js';
import { AvatarBrain } from './avatar/brain.js';
import { AvatarChannel } from './avatar/avatarChannel.js';
import { CliPool } from './avatar/cliPool.js';
import { watchConversation } from './personas/conversationWatch.js';
import { ConversationService } from './avatar/conversation.js';
import { BriefFlag } from './avatar/briefFlag.js';
import { CompanionBody } from './avatar/body.js';
import { BRAIN_SEAT, BrainBus, TurnGate, type SeatSpec } from './brain/bus.js';
import { ReturnPath } from './brain/returnPath.js';
import { seatBriefer } from './brain/spoolUp.js';
import { dataQuestionCall } from './brain/helperRequest.js';
import { VoiceFirstLine } from './brain/voiceFirstLine.js';
import { CHAT_SEAT, DATA_SEAT, HELPER_QUESTION_CALL, OBS_SEAT } from '@nakama/contracts/skillBook';
import { PersonaWarmup } from './personas/warmup.js';
import { brainParticipant, settingsRelaunch, type WarmupWiringDeps } from './personas/warmupWiring.js';
import { StreamStats } from './avatar/streamStats.js';
import { cutWhole, sanitizeChatInput } from './stream/chat/promptGuard.js';
import { TurnContext, refusedChatLine, type RecentChatLine } from './avatar/turnContext.js';
import { SavedSentences } from './server/routes/avatar.js';
import { TURN_CONTEXT_CHAT_WINDOW_MS, TURN_CONTEXT_HEARD_WINDOW_MS } from '@nakama/contracts/brain';
import type { PersonaConfig } from './personas/types.js';
import { ThoughtDirector } from './avatar/thoughtDirector.js';
import { LatencyTracker } from './avatar/latencyTracker.js';
import { EntitlementStore } from './entitlement/store.js';
import { VoiceService } from './voice/service.js';
import { warmInstalledVoices } from './voice/startWarm.js';
import { devEventsFromEnv } from './diagnostics/devEvents/compose.js';
import { voiceTurnTrigger } from './diagnostics/devEvents/voiceTurnTrigger.js';
import { replyTrigger } from './diagnostics/devEvents/replyTrigger.js';
import { voiceOutputRoutes } from './server/routes/voice.js';
import { SpokenHistory } from './voice/spokenHistory.js';
import { ModuleRegistry } from './settings/moduleRegistry.js';
import { readAgentUpdates } from '@nakama/contracts/plugin';
import { DoorStore, PLUGIN_GRANTS_FILE } from './plugins/door/doorStore.js';
import { PluginMouth } from './plugins/door/doorMouth.js';
import { CONNECT_FILE } from './plugins/door/connectText.js';
import { MODULE_IDS, registerProfileModules, streamerBotRuntime } from './settings/profileModules.js';
import { ProfileService } from './settings/profileService.js';
import { isQuietAt, quietBusView, quietHubView } from './settings/quietHours.js';
import { normalizeCompanionPrefs } from './settings/companionPrefs.js';
import { feedCompanionPrefs } from './settings/companionPrefsFeed.js';
import { companionPrefsCommand } from './settings/companionPrefs.js';
import { SessionRange } from './settings/sessionRange.js';
import { companionReach } from '@nakama/contracts/companionReach';
import { companionCanFly } from '@nakama/contracts/companion';
import { RANGE_CALL } from '@nakama/contracts/skillBook';
import { SessionEnergy } from './settings/sessionEnergy.js';
import { SessionDistance } from './settings/sessionDistance.js';
import { normalizeProfile } from './settings/profile.js';
import { listPropPackages } from './avatar/library.js';
import { companionsWithoutModel } from './avatar/species/catalog.js';
import { companionLook, listCompanions } from './avatar/species/companions.js';
import { createNotebook } from './memory/notebook/index.js';
import { NOTEBOOK_FOLDER } from './memory/knowledge/layout.js';
import { notebookSeat } from './brain/notebookSeat.js';
import { reportMissingModels } from './avatar/species/missingModels.js';
import { libraryPackageFiles } from './avatar/species/packageFiles.js';
import { BodyPortrait } from './avatar/species/portrait.js';
import { MemoryStore } from './memory/store.js';
import { MEMORY_RECENT_DIGESTS_MAX, answerMemoryAsk, parseMemoryAsk } from './memory/brainQuery.js';
import { sessionHistory } from './memory/record/sessionHistory.js';
import { MemoryIndex } from './memory/search.js';
import { AGENT_ROLES, BRAIN_BUDGET, DATA_BUDGET } from './brain/agents/roles.js';
import { AgentUsage } from './brain/agents/usage.js';
import { Watcher } from './brain/agents/watcher.js';
import { RuleChoreographer, ScriptStore } from './brain/agents/choreography.js';
import { StretchNudger, stretchReminderOn } from './brain/agents/focus.js';
import { ScriptChannel } from './brain/agents/scriptChannel.js';
import { PresenceSignal } from './brain/agents/presence.js';
import { GameHush, quietWhileGamingOn } from './brain/agents/gameHush.js';
import { obsSetup, OBS_DEFAULT_PORT, OBS_PASSWORD_KEY } from './stream/obs/obsSetup.js';
import { SceneEnergy } from './stream/obs/sceneEnergy.js';
import { sceneFact, sceneFactBlock } from './stream/obs/sceneFact.js';
import { OverlayWalls } from './stream/obs/overlayPart.js';
import { SceneLooker, clearSavedLooks } from './stream/obs/sceneLook.js';
import { PRUNE_EVERY_MS, keepLook, pruneDays, screenshotsRoot } from './stream/obs/screenshotHome.js';
import { ScreenshotPrefsStore } from './stream/obs/screenshotPrefs.js';
import { printDescriber, sceneLookCall } from './brain/sceneLookSeat.js';
import { companionSheetLines } from './brain/companionSheet.js';
import { ObsScenes } from './stream/obs/sceneSubscription.js';
import { SecureKeyStore } from './core/secureKeyStore.js';
import { migrateSbPassword, SbPassword } from './settings/sbPassword.js';
import { Bedtime, InputClock, MorningHello, ReturnWatcher, WelcomeBack, bedtimeOn, goodMorningOn, nameFromFirstMeeting, showInBubble } from './brain/agents/day.js';
import { readFirstMeetingText, userNameReader } from './onboarding/firstMeeting.js';
import { refreshUserBlocks } from './personas/claudeMd.js';
import { defaultPersonaId } from './personas/activePersona.js';
import { normalizeUserName, userBriefLine } from './settings/facts.js';
import { tierModel } from './cli/tiers.js';
import { adapterForCommand } from './cli/adapters.js';
import { createModerationExecutor } from './security/moderation/actions.js';
import { createModerationGate } from './security/moderation/gate.js';
import { createModerationAuditFile, createModerationLogSink } from './security/moderation/logSink.js';
import { takeModerationSecret } from './security/moderation/secret.js';
import { ConnectorHealthFlags, watchConnectorHealth, whenUp } from './plugins/connectors/health.js';

/** The rule choreographer writes a fresh routine this often (no model call). */
const CHOREOGRAPHY_EVERY_MS = 60 * 60 * 1000;
/** How often the daemon looks whether quiet hours began or ended (the bedtime settle). */
const BEDTIME_CHECK_MS = 60 * 1000;

async function main(): Promise<void> {
  const moderationSecret = takeModerationSecret(process.env);
  // The load timeline (LT1): the daemon times its own start steps; the renderers and the shell report theirs.
  const loadLog = logger.child({ component: 'load' });
  let timelineSave: TimelineSaver | null = null;
  const loadTimeline = new LoadTimeline({ log: (line) => loadLog.info(line), onChange: () => timelineSave?.schedule() });
  const boot = stepTimer((s) => loadTimeline.record(s), 'daemon', runId('daemon', performance.timeOrigin));
  boot.since('node.start', performance.timeOrigin);

  const dataDirOverride = process.env.NAKAMA_DATA_DIR;
  const settings = await boot.time('settings.load', () => loadSettings(dataDirOverride));
  // Earlier starts' runs come back behind this one (the readout compares a cold start with a warm one).
  const timelineFile = loadTimelinePath(settings.dataDir);
  loadTimeline.restore(await readSavedTimeline(timelineFile));
  timelineSave = timelineSaver(timelineFile, () => loadTimeline.snapshot(), (err) => loadLog.warn({ err: String(err) }, 'load timeline not saved'));
  timelineSave.schedule();
  // The tool guard's counts are on disk from the start (diagnostics/tool-guard.json), readable with no daemon running.
  await attachToolGuardFile(toolGuardLedger, settings.dataDir, (err) => loadLog.warn({ err: String(err) }, 'tool guard counts not saved'));
  // The key store loads before the settings store: the Streamer.bot password moves out of settings.json (M0 to M5,
  // settings/sbPassword.ts) before anything else can write that file. A failed step keeps it working from there.
  const keys = await boot.time('keys.load', () => SecureKeyStore.load(settings.dataDir));
  const sbLog = logger.child({ component: 'sb-password' });
  const sbMove = await boot.time('sb-password.move', () => migrateSbPassword({
    settingsPath: join(settings.dataDir, 'settings.json'), keys, reload: () => SecureKeyStore.load(settings.dataDir),
    warn: (fields, message) => sbLog.warn(fields, message), info: (fields, message) => sbLog.info(fields, message),
  }));
  const sbPassword = new SbPassword(keys, process.env, sbMove.carry, sbMove.notice);
  if (sbPassword.state() === 'unreadable') sbLog.warn({ state: 'unreadable' }, 'Streamer.bot password: saved but unreadable; type it again in Settings');
  const settingsStore = new SettingsStore(settings, { sbPassword });

  logger.info(
    {
      version: DAEMON_VERSION,
      dataDir: settings.dataDir,
      host: settings.host,
      port: settings.port,
    },
    'nakama daemon starting',
  );

  const personasDir = join(settings.dataDir, 'personas');
  const sessionsDir = join(settings.dataDir, 'sessions');
  const personaStore = new PersonaStore({
    personasDir,
    // Read through the store so live edits to default cooldowns (Settings page)
    // apply to the next persona created — no daemon restart needed.
    defaults: () => ({ cooldowns: settingsStore.get().defaultCooldowns }),
  });
  // Nakama ships no persona: the folder is made, nothing is copied in; the first run makes the user's own.
  // The step keeps its old timeline name (`personas.seed`): `diagnostics/loadTimeline.ts` admits known names only.
  await boot.time('personas.seed', () => personaStore.ensureFolder());

  const bus = new EventBus();
  // One session per stream (memory R3): built before any persona starts, so the first On is seen.
  const streamSessions = new StreamSessions({ bus });
  // The second brain: plain notes under <dataDir>/memory and a local index. The analyst's journal is built with the
  // analyst, below, once its writers exist.
  const memoryIndex = new MemoryIndex();
  const knowledge = await boot.time('knowledge.open', () => openKnowledgeRoot({ settings: settingsStore, dataDir: settings.dataDir }));
  // The Brain's notes root: the notebook, `<Nakama folder>/memories/notebook` since the
  // 2026-11-23 layout (memory/knowledge/layout.ts). The streamer's notes are beside it, in `memories/notes`.
  const brainNotesRoot = (): string => knowledge.notebook();
  // The memory store: one SQLite file in the chosen Nakama folder, written only by this recorder. Null when it
  // could not start (the reason is logged); the daemon runs without it.
  // The file is in that folder unless the streamer moved it to the private one; the switch stops the words only (R5).
  const recording = startRecording({
    path: memoryFilePath(settingsStore.get(), settings.dataDir, knowledge.root()), bus, sessions: streamSessions,
    saving: () => memorySaving(settingsStore.get()),
    savingHeard: () => heardSaving(settingsStore.get()),
  });
  const memory = new MemoryStore(settings.dataDir, memoryIndex, { root: knowledge.notes, shown: { prefix: NOTEBOOK_FOLDER, root: knowledge.notebook } });
  await boot.time('memory.open', () => memory.open());
  // Model calls per agent role: the hourly budgets and Settings → Brain's counts.
  const agentUsage = new AgentUsage();
  const canary = new CliCanary(settingsStore, bus);
  // Chat-safety: chat-facing CLIs get no tools by default (s-chat-guardrails Layer 0).
  const chatCliSafeMode = (): boolean => settingsStore.get().security?.chatCliSafeMode !== false;
  // Companion CLI (Settings picker): detect installed CLIs by version call only, never a prompt.
  // The search PATH is the user's shell PATH (cli/shellPath), and a chosen install wins over PATH order.
  for (const adapter of CLI_ADAPTERS) preferInstall(adapter.command, settingsStore.get().cliInstalls?.[adapter.id] ?? null);
  const companionCli = new CompanionCliDetector({ searchPath: () => adoptShellPath(), preferred: id => settingsStore.get().cliInstalls?.[id] });
  const cliDetectStart = Date.now();
  void companionCli.refresh().then(
    (clis) => {
      boot.since('cli.detect', cliDetectStart);
      logger.info({ detected: clis.filter((c) => c.installed).map((c) => `${c.id} ${c.version}`) }, 'companion CLIs detected');
    },
    (err: unknown) => logger.warn({ err }, 'companion CLI detection failed'),
  );
  const conversationCatalog = new ConversationCatalog(companionCli);
  const stopProcessTree = (pid: number) => killPersonaProcess(pid, () => {});
  // The session transcript: the whole session in one file beside the CLIs' own, covering
  // everything heard while "Save everything heard" holds (memory/record/location.ts heardSaving: unset, the profile decides),
  // and only what was said to the companion otherwise.
  const sessionTranscript = new SessionTranscript({ sessionsDir, bus,
    scope: () => (heardSaving(settingsStore.get()) ? 'everything' : 'said'),
    activePersona: () => manager.activeForRoles()?.id });
  const manager: PersonaManager = new PersonaManager({ store: personaStore, bus, personasDir, sessionsDir, safeMode: chatCliSafeMode,
    transcript: sessionTranscript,
    stopProcessTree,
    captureCliSession: command => canary.capture(command), companionCli: () => settingsStore.get().companionCli,
    companionGate: companionGate(companionCli, () => settingsStore.get().companionCli), validateBrain: brain => conversationCatalog.resolve(brain),
    brainStatus: (id, command) => canary.status(manager.get(id), command),
    checkBrain: id => runSelfCheck({ canary, manager, store: chatStore, bus, redetect: () => companionCli.refresh() }, id),
  });
  manager.installDebugLogging();
  // Reset legacy On flags before any request can start a new session.
  await manager.syncOnStartup();

  // One memory store: the chat store hands every accepted line to the recording and writes no file of its own.
  // Moderation never depends on memory: a hide is kept in the memory file when it can be, else in Nakama's own file.
  const markKeeper = new MarkKeeper({ file: join(settings.dataDir, 'moderation-marks.json'), recording });
  const chatStore = new ChatStore({
    onAccepted: (event, hidden) => recording?.saveChat(event, hidden),
    audit: (record) => markKeeper.save(record),
  });
  chatStore.restoreMarks(markKeeper.restore());
  const viewersDir = () => join(knowledge.notes(), 'viewers');
  const viewerStore = new ViewerStore({ viewersDir, root: knowledge.notes });
  // The old viewer notes stay on disk and are no longer written; their first seen and visit count are copied in once.
  void recording?.importViewerNotes(viewersDir()).catch((err: unknown) => logger.warn({ err: String(err) }, 'viewer notes were not copied into the memory file'));
  // Shared round-trip latency tracker (s-voice-latency): brain records event→reaction; the
  // renderer reports say→first-audio via telemetry; surfaced in the avatar diagnostics snapshot.
  const avatarLatency = new LatencyTracker();
  // The companion's body (the one-brain path): the latest move registry and state line off the avatar
  // socket, and the one place a move the brain asked for is checked and sent down the control channel.
  // The session's energy: the Settings control and an energy the brain asked for and the renderer took
  // set ONE value, and every companionPrefs a renderer is sent reads it, a reconnect's greeting included.
  const sessionEnergy = new SessionEnergy();
  // The range in force is laid over the energy's: `sessionRange` is built below, beside the companion it reads.
  const companionPrefsInForce = () => sessionRange.over(sessionEnergy.over(normalizeCompanionPrefs(settingsStore.get().companion)));
  // What the body looks like (the picture as option a): one line worded from the manifest of the companion in use,
  // read at boot and again when another species is chosen. The same read holds what that companion is (its
  // manifest's `kind`), which the brief's first sentence names. No prop folder is read for it (port S10, Part A).
  const chosenSpecies = () => normalizeCompanionPrefs(settingsStore.get().companion).species;
  const packageFiles = libraryPackageFiles();
  // The portrait also carries the companion's sheet: its moves, its alert dances and whether it flies, from the same
  // manifest in the same read.
  const bodyPortrait = new BodyPortrait({ chosen: chosenSpecies, companions: async () => (await listCompanions(packageFiles)).installed, sheetOf: companionSheetLines });
  let portraitOf = chosenSpecies();
  void bodyPortrait.refresh();
  // The chosen companion's manifest, for its spellbook in the Brain's boot brief (brain/spellbookSkills.ts).
  let spellCompanion: { id: string; manifest: Record<string, unknown> } | null = null;
  let spellWrites: Promise<void> = Promise.resolve();
  const loadSpellCompanion = async (): Promise<void> => {
    const id = chosenSpecies();
    const c = (await listCompanions(packageFiles).catch(() => null))?.installed.find((i) => i.info.id === id);
    spellCompanion = c && id ? { id, manifest: c.manifest as Record<string, unknown> } : null;
    reachChanged();
  };
  // WHAT THIS COMPANION CAN REACH: its ranges, energies and distances, read from its manifest and
  // its live body. Told again when another companion is read or a body connects or leaves; the range in force is
  // re-clamped then, and a page hears both on `companion.live`.
  const reachListeners = new Set<() => void>();
  const reachNow = () => companionReach({ ...(spellCompanion ? { manifest: spellCompanion.manifest } : {}), registry: companionBody.moves() });
  const reachChanged = (): void => { sessionRange.check(); for (const l of reachListeners) l(); };
  const reach = { current: reachNow, onChange: (l: () => void) => { reachListeners.add(l); return () => { reachListeners.delete(l); }; } };
  // The session range: the brain's `range` row and the saved setting, clamped by the one flight rule. A change of the
  // range in force reaches every renderer at once (the renderer already plays `companionPrefs.range`).
  const sessionRange = new SessionRange({
    saved: () => normalizeCompanionPrefs(settingsStore.get().companion).range,
    flies: () => (spellCompanion ? companionCanFly(spellCompanion.manifest) : (companionBody.moves()?.body?.fly ?? null)),
  });
  sessionRange.onChange(() => avatarHub.broadcast(companionPrefsCommand(companionPrefsInForce(), normalizeProfile(settingsStore.get().profile))));
  void loadSpellCompanion();
  bus.subscribe((event) => {
    if (event.type !== 'companion.prefs' || event.prefs.species === portraitOf) return;
    portraitOf = event.prefs.species;
    void bodyPortrait.refresh();
    void loadSpellCompanion();
    void secondBrain.general.switchCompanion().catch((err: unknown) => logger.warn({ err: String(err) }, 'second brain: About companion was not settled'));
    settingsSeat.post({ kind: 'changed', key: 'companion', text: `companion: ${portraitOf}` }); // one line, once; the newest wins
  });
  // THE BRAIN BUS (brain/bus.ts): everything else talks with the one conversation
  // brain through it. A seat joins through the one door; its reports ride the brain's next turn once; a skill row
  // that calls a seat runs only from the streamer's own voice. A game's engine brain is one more `join`.
  // Each report the bus drops (its cap, its age) or cuts is one line in the session log, never its text.
  const busDropLog = logger.child({ component: 'brain-bus' });
  const brainBus = new BrainBus(Date.now, (fields, message) => busDropLog.info(fields, message));
  // The gate, counting the streamer's turns, so a Brain reply to a viewer is said after his answer.
  const turnGate = new StreamerFirstGate(new TurnGate());
  // Chat's briefs to the Brain and to Data (brain topology S2): every one through the chat helper's own door, capped a minute.
  const chatBriefs = new ChatBriefs({ door: brainBus.doorFor('chat') });
  const joinSeat = (spec: SeatSpec) => {
    const joined = brainBus.join(spec);
    if (!joined.ok) throw new Error(`brain bus: seat '${spec.id}' could not join: ${joined.why}`);
    return joined.seat;
  };
  // THE NOTEBOOK (§ D7): one sandboxed root, <Nakama folder>/memories/notebook (memory/knowledge/layout.ts),
  // the Brain's own notes root (the old <dataDir>/notebook is copied in once, never deleted). The seed's companion is the chosen
  // package; the seat is the skill book's four memory rows, reached only from the streamer's voice (brain/notebookSeat).
  const notebook = createNotebook({
    dataDir: () => settings.dataDir,
    root: () => brainNotesRoot(),
    log: logger.child({ component: 'notebook' }),
    // The About pages left the notebook for the second brain's General (the Second brain tab): moved at every open.
    settleAbout: () => secondBrain.general.settle(),
  });
  // The companion in use, from its own package: About companion's locked system description (memory/secondBrain/general.ts).
  const companionSeed = async () => {
    const c = (await listCompanions(packageFiles)).installed.find((i) => i.info.id === chosenSpecies());
    return c ? { id: c.info.id, name: c.info.name, ...(c.info.kind ? { kind: c.info.kind } : {}), look: companionLook(c) } : null;
  };
  const nb = notebookSeat(notebook);
  joinSeat(nb.spec);
  // What changed in the settings after On: one short line each (the long blocks went once, at On).
  // Its one call is the skill book's `range` row: the brain sets the session range, refused when the companion cannot reach it.
  const settingsSeat = joinSeat({ id: 'settings', source: 'data', calls: { [RANGE_CALL]: (call) => [sessionRange.ask(call.words).text] } });
  // A scene the streamer gave an energy asks the body for it through the body's own checked door, and again each
  // time a renderer joins, so one that connects while the scene is on is told its energy.
  const sceneEnergy: SceneEnergy = new SceneEnergy({ move: (req, source) => companionBody.move(req, source) });
  const companionBody: CompanionBody = new CompanionBody({
    send: (cmd) => avatarHub.send(cmd), onEnergy: (report) => sessionEnergy.follow(report), kind: () => bodyPortrait.kind(), look: () => bodyPortrait.get(), sheet: () => bodyPortrait.sheet(),
    // The stage's distance level, for the Movement tab's distance row (`live.distance` on `companion.live`); live only, never saved.
    onDistance: (level) => sessionDistance.follow(level),
    onConnected: () => { sceneEnergy.bodyConnected(); sessionDistance.bodyChanged(); reachChanged(); },
    onDisconnected: () => { sessionDistance.bodyChanged(); reachChanged(); },
    // The skill book in force (the shipped book and each joined seat's chapter) and the calls the seats answer now.
    book: () => brainBus.book(), seats: () => brainBus.calls(),
    // A connector seat's rows are offered locked ("OBS is not connected") while its flag is not green; read each turn.
    locks: () => connectorHealth.locks(),
  });
  // After the body, so `connected` names a built body; the body reaches it only through closures run after boot.
  const sessionDistance = new SessionDistance({ connected: () => companionBody.connected });
  const avatarHub = new AvatarHub({ bus, latency: avatarLatency, loadSteps: loadTimeline, body: companionBody });
  // Say-lane arbiter (#104 §5, first slice): says are strict FIFO through ONE mouth — an
  // alert landing mid-conversation-reply QUEUES until the reply's audio finishes (sayDone)
  // instead of cancelling it. The channel writes via the hub's raw broadcast.
  // An old species package without its model is still named at boot (NAK-LOAD-001) while its folder is in the
  // library; the species list names its own companions missing theirs (`/api/species`). It goes with the folder.
  const listMissingModels = async () => companionsWithoutModel(await listPropPackages());
  void reportMissingModels({ list: listMissingModels, log: logger, note: (kind, detail) => avatarHub.noteFault(kind, detail) });
  const avatarChannel = new AvatarChannel({ send: (cmd) => avatarHub.broadcast(cmd) });
  avatarHub.attachChannel(avatarChannel);
  // The size, energy and range reach every renderer on the avatar channel when the prefs or the profile change
  // (the route greets each new one).
  feedCompanionPrefs(bus, (cmd) => avatarHub.broadcast(cmd), () => ({
    prefs: companionPrefsInForce(),
    profile: normalizeProfile(settingsStore.get().profile),
  }));
  // Local-first entitlement: gates the pro/ultra voice tiers (Pro trial survives restarts).
  const entitlementStore = await boot.time('entitlement.load', () => EntitlementStore.load(settings.dataDir));
  // The avatar brain maps events (alerts → reactions) to renderer intents. The
  // entitlement accessor gates the spoken voice tier (pro/ultra → lite fallback).
  // Quiet hours (Settings → first screen): the companion rests. The brain does not see stream
  // alerts and the thought director's bubbles are dropped; spoken conversation is untouched.
  const isQuiet = (): boolean => isQuietAt(normalizeCompanionPrefs(settingsStore.get().companion).quietHours, new Date());
  // What the chat helper says aloud goes to the conversation, built below; read lazily (brain-drives-body, 22:49).
  let conversationRef: ConversationService | undefined;
  const brain: AvatarBrain = new AvatarBrain({
    companionEvents: () => normalizeCompanionPrefs(settingsStore.get().companion).events,
    // One voice: while no persona is On, lines are said in the default persona's saved voice (avatar/brain.ts voiceFor).
    defaultPersona: async () => {
      const personas = await personaStore.list();
      const id = await defaultPersonaId({ stored: settingsStore.get().defaultPersona, personas, personasDir, active: manager.activeForRoles()?.id ?? null });
      return personas.find((p) => p.id === id);
    },
    onChatSaid: (said) => conversationRef?.chatSaid(said),
    streamerFirst: turnGate,
    isSilentCheck: (personaId, chatId) => canary.isSilent(personaId, chatId),
    bus: quietBusView(bus, isQuiet),
    hub: avatarHub,
    manager,
    entitlement: () => entitlementStore.entitlement(),
    latency: avatarLatency,
    // The brain topology (S2): while the companion is On, each event's line is the Chat CLI's, never parsed, spoken by
    // the avatar brain as `source: 'chat'` and briefed to the Brain. `dispatcher` is read lazily, at the first alert.
    events: chatEventAnswer({
      on: (id) => activePersona()?.id === id && isOn(id),
      drafter: { draft: (id, prompt, opts) => dispatcher.draft(id, prompt, opts) },
      briefs: chatBriefs,
      // An answered alert is the Brain's budget, asked before the call (the old road's rule): the chat budget is the
      // mentions' own. Told no, the alert speaks its template line.
      allow: () => agentUsage.allow('brain', BRAIN_BUDGET.callsPerHour),
      spent: () => agentUsage.record('brain'), // one model call per answered event
    }),
  });
  // ── The MANAGER PATTERN (c-queue-pool, #104 §4): the daemon routes; role-specialized
  // CLIs do the thinking. The registry below IS the routing table — adding a role is
  // config, not code. Per-role serialized queues + separate processes mean a slow role
  // (an hourly data digest) can NEVER hang the conversation or the main chat/alert CLI.
  const activePersona = (): PersonaConfig | undefined => manager.activeForRoles();
  const isOn = (id: string): boolean => { const state = manager.get(id)?.state; return state === 'running' || state === 'spawning'; };
  // The Brain's own folders: the notebook it may write, the screenshots and its spellbook it may
  // only read. Handed to the conversation role alone; a brain that cannot fence its file tools ignores them.
  await mkdir(screenshotsRoot(settings.dataDir), { recursive: true }).catch(() => undefined);
  await mkdir(join(settings.dataDir, SPELLBOOK_SKILLS_DIR), { recursive: true }).catch(() => undefined);
  /** The active persona's Brain runs on Claude: the one brain whose own file tools Nakama fences. */
  const brainIsClaude = (): boolean => {
    const persona = activePersona();
    return !!persona && providerFor(companionLaunch(persona.cli, effectiveBrain(persona, settingsStore.get().companionCli)).command) === claudeProvider;
  };
  // Read only (Brainstorm 6): the Data Scientist is the only hand on the notes and the
  // notebook, so the Brain holds no tool that writes; a change is the `notes_job` row.
  const brainFolders = () => ({ notes: brainNotesRoot(), readOnly: true, read: [screenshotsRoot(settings.dataDir), join(settings.dataDir, SPELLBOOK_SKILLS_DIR)] });
  const cliPool = new CliPool({
    bus, sessionsDir, personasDir, activePersona, safeMode: chatCliSafeMode, validateBrain: p => manager.validatePersonaBrain(p), stopProcessTree,
    brainFolders, transcript: sessionTranscript,
    // The brain topology: the Brain and the Data Scientist are core seats, never evicted while their companion is On,
    // and a new process of either is told to its briefer so it is briefed again and checks in again.
    isOn: (id) => isOn(id),
    onSpawn: (role, personaId) => {
      if (!isOn(personaId)) return; // Off: nothing is waiting for a check-in, and nothing is briefed
      if (role === 'conversation') conversation.brainRespawned();
      else void seats.respawned(role);
    },
  });
  // A brain replaced while its persona stays On (an editor save) is warmed again, quietly: no second greeting.
  // An Off, or a brain saved while Off, restarts no role and warms nothing.
  const warmupWiring = (): WarmupWiringDeps => ({
    warmup, isOn,
    onIds: () => manager.list().filter((m) => isOn(m.id)).map((m) => m.id),
    beginReplacement: (id) => cliPool.beginBrainReplacement(id),
    launchOf: (id) => manager.get(id)?.persona,
    relaunch: (wake) => manager.relaunchEnabled(wake),
  });
  manager.setBrainParticipant((id) => brainParticipant(warmupWiring())(id));
  // A saved brain choice swaps the running companion at once (no restart): every persona relaunches
  // on it (role CLIs follow on their next turn), then the companion's self-check starts.
  const brainSwitch = new BrainSwitch({
    // The Settings brain swap relaunches the persona that is on: its conversation CLI is warmed again, quietly.
    relaunch: (wake) => settingsRelaunch(warmupWiring())(wake),
    companionId: () => manager.companionId(),
    check: (personaId) => runSelfCheck({ canary, manager, store: chatStore, bus, redetect: () => companionCli.refresh() }, personaId),
  });
  // idleEvictMs: an unused role CLI is stopped (RAM/CPU back to the game) + lazily respawns on next use, but only
  // while its companion is Off: both are `core` (the brain topology), up as long as the companion is On.
  cliPool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 45_000, idleEvictMs: 15 * 60 * 1000, core: true });
  cliPool.registerRole({ role: 'data', label: 'Data Scientist', replyWaitMs: 120_000, idleEvictMs: 20 * 60 * 1000, core: true });
  // The data seat's VOICE session (the learning loop's security read, F3): the same brain role as `data`, its own CLI
  // and session, handed only the turns that may grow an About note, so no stream line is ever in its context. Not
  // core: it runs a few turns per pass and is evicted when idle.
  cliPool.registerRole({ role: DATA_VOICE_ROLE, brain: 'data', label: 'Data Scientist (voice)', replyWaitMs: 120_000, idleEvictMs: 10 * 60 * 1000 });
  // The choreographer (streamer): behaviour scripts written ahead of time, from rules for now.
  // Every script saved also goes to the overlay live (the engine's director plays it); quiet hours
  // never hold it back (bedtime is one), so it goes on the raw broadcast.
  const scripts = new ScriptChannel({ store: new ScriptStore(settings.dataDir), send: (cmd) => avatarHub.broadcast(cmd) });
  // Presence for the director: keys or mouse active, and the foreground app's kind (never a title).
  const presence = new PresenceSignal();
  const choreographer = new RuleChoreographer();
  let choreoTimer: ReturnType<typeof setInterval> | null = null;
  // Two hours at the desk brings a stretch (rule-based): the shell's idle-time samples feed it.
  const stretch = new StretchNudger({
    scripts,
    enabled: () => stretchReminderOn(normalizeCompanionPrefs(settingsStore.get().companion).stretchReminder, settingsStore.get().profile),
    quiet: isQuiet,
  });
  // Nakama's day: a morning hello by the first-meeting name, a wordless welcome back, and a bedtime
  // settle in quiet hours (a good-night line first when the user is still at the desk).
  const companionPrefs = () => normalizeCompanionPrefs(settingsStore.get().companion);
  // Quiet while I game: a game in front hushes everything unprompted (thoughts, greetings, good night).
  const hush = new GameHush({ presence, enabled: () => quietWhileGamingOn(companionPrefs().quietWhileGaming) });
  // The user's line in every persona's brief: written into each persona's notes at start and whenever the
  // name or the facts change (personas/claudeMd.ts); a CLI reads it at its next start.
  const refreshUserBriefs = async (): Promise<void> => {
    await refreshUserBlocks(await personaStore.list(), personasDir, userBriefLine(settingsStore.get()),
      (personaId, err) => logger.warn({ personaId, err: String(err) }, 'the user line was not written into a persona brief'));
  };
  // The day's name: the stored setting, else once the first meeting's own file, read where the first run
  // wrote it (under the knowledge root when there is one) and kept as the setting from then on.
  const readName = userNameReader({
    stored: () => settingsStore.get().userName,
    readText: () => readFirstMeetingText(settings.dataDir),
    parse: nameFromFirstMeeting,
    keep: async (name) => {
      const kept = (await settingsStore.setUserName(name)).userName ?? null;
      await refreshUserBriefs();
      return kept;
    },
  });
  const greetOn = () => goodMorningOn(companionPrefs().goodMorning, settingsStore.get().profile);
  const morning = new MorningHello({
    scripts,
    enabled: greetOn,
    quiet: isQuiet,
    readName,
    say: hush.gate((text: string) => showInBubble((cmd) => quietHubView(avatarHub, isQuiet).send(cmd), text)),
  });
  const inputClock = new InputClock();
  const returns = new ReturnWatcher(inputClock, [morning, new WelcomeBack({ scripts, enabled: greetOn, quiet: isQuiet })]);
  const bedtime = new Bedtime({
    scripts,
    enabled: () => bedtimeOn(companionPrefs().bedtime),
    quiet: isQuiet,
    lastInput: () => inputClock.lastInput(),
    readName,
    // Quiet hours have just begun, so this line goes to the hub itself: the quiet view would drop it.
    say: hush.gate((text: string) => showInBubble((cmd) => avatarHub.send(cmd), text)),
  });
  const bedtimeTick = () => void bedtime.tick(Date.now()).catch((err: unknown) => logger.warn({ err: String(err) }, 'bedtime script not saved'));
  bedtimeTick();
  const bedtimeTimer = setInterval(bedtimeTick, BEDTIME_CHECK_MS);
  bedtimeTimer.unref?.();
  const writeScript = () => void scripts.save(choreographer.compose(new Date())).catch((err: unknown) => logger.warn({ err: String(err) }, 'behaviour script not saved'));

  // Data-Scientist skeleton (#105): a light bus collector feeds an HOURLY digest to the
  // `data` role CLI; its reply becomes the rolling Stream Summary ARTIFACT other CLIs
  // read (artifacts over relay — most data asks are a zero-hop file read).
  const streamStats = new StreamStats(bus);
  // The streamer's heard lines for the recent-context block: the same book the wake reads (server/routes/avatar.ts),
  // fed by the same mic.sentence events. Memory only, bounded by SAVED_SENTENCES_MAX.
  const heardBook = new SavedSentences();
  bus.subscribe((e) => { if (e.type === 'mic.sentence') heardBook.saw(e); });
  const alertRing = new AlertRing(bus);
  const streamDir = () => join(knowledge.notes(), 'streams');
  // LIVE STREAM CONTEXT for conversation turns: the summary artifact + the last few chat
  // messages, so the co-host can answer "what's chat saying?" with ZERO cross-CLI hops.
  // SECURITY: chat lines are UNTRUSTED viewer text → sanitized with the active persona's
  // markers + framed as data (s-chat-guardrails).
  const activeMarkers = () => {
    const rf = activePersona()?.responseFormat;
    return { open: rf?.openMarker, close: rf?.closeMarker, skip: rf?.skipMarker };
  };
  // The summary is the running session's newest saved row; the whole context enters the turn
  // inside the untrusted_stream_context fence (cli/pty/inject.ts).

  // The chat seat: every chat line is one report, once (it replaces the chat lines every spoken turn used to carry),
  // and `ask_chat` reads the newest lines on demand. The text is viewers' own: cleaned here, quoted and fenced there.
  const chatLine = (user: string, text: string) => `${sanitizeChatInput(user, activeMarkers())}: ${sanitizeChatInput(text, activeMarkers())}`;
  // THE ONE CHAT SOURCE of the stream window: `ask_chat` and the spoken turn's
  // recent-context block read the same lines. A refused link is its sender and the refusal, never its words.
  const streamChat = (windowMs: number, now = Date.now()): RecentChatLine[] => [
    ...streamStats.recentChat(windowMs, now),
    ...dispatcher.refusedRows().filter((r) => r.at >= now - windowMs).map(refusedChatLine),
  ].sort((a, b) => a.at - b.at);
  // THE CONNECTOR HEALTH FLAGS: one flag per connector, read
  // live from the connection already held (OBS: `obsScenes`' one reader, never the per-look socket; Streamer.bot: its
  // client). A connector seat's calls are wrapped once (`whenUp`); `connector.health` goes out on each change.
  const connectorHealth = new ConnectorHealthFlags({
    obs: () => obsScenes.snapshot().state === 'connected',
    streamerbot: () => sbClient.connectionState === 'connected',
  }, (event) => bus.publish(event));
  // THE BRAIN'S OWN SEAT (brain topology S1): it takes no call and posts no report. It joins so its spool-up shows
  // beside its helpers'; its warm-up turn is its brief and its answer its check-in (ConversationService.warmUp).
  joinSeat({ id: BRAIN_SEAT, source: 'data', checksIn: true });
  const chatSeat = joinSeat({
    id: CHAT_SEAT, source: 'chat', checksIn: true, // the Chat CLI is briefed at On and must check in (brain/spoolUp.ts)
    role: { is: 'the chat side of this companion', tasks: 'read stream chat, answer viewers and stream alerts in a short line, and answer what the brain asks about chat', reports: 'each chat line and what chat is talking about', book: helperBookBrief(chatBook()) },
    // `ask_chat` is a Chat CLI turn over the newest lines (S2); the lines themselves when the CLI gives nothing.
    calls: whenUp(connectorHealth, CHAT_SEAT, { [HELPER_QUESTION_CALL]: chatRequestHandler({
      drafter: { draft: (id, prompt, opts) => dispatcher.draft(id, prompt, opts) },
      personaId: () => { const p = activePersona(); return p && isOn(p.id) ? p.id : null; },
      // The refused link lines ride too, as who and the refusal, never their words: the helper knows why a link is absent.
      recent: () => {
        const lines = streamChat(10 * 60 * 1000);
        return [
          ...lines.filter((l) => !l.refused).slice(-10).map((l) => chatLine(l.user, cutWhole(l.text, 140))),
          ...lines.filter((l) => l.refused).slice(-5).map((l) => chatLine(l.user, LINK_REFUSED_LINE)),
        ];
      },
      markers: activeMarkers,
      spent: () => agentUsage.record('chat'),
    }) }),
  });
  // Every CHAT_REPORT_EVERY_MS one cycle report counts the lines, and each unmentioned question is a report of its own
  // to the Brain, as data (stream/chat/chatReports.ts). No question is a Chat CLI turn: the Chat CLI answers mentions only.
  const chatReports = new ChatReports({
    seat: chatSeat,
    clean: (text) => sanitizeChatInput(text, activeMarkers()),
    mentioned: (chat) => { const p = activePersona(); return !!p && triggerMatch(p, chat).match; },
  });
  chatReports.start();
  bus.subscribe((event) => {
    if (event.type === 'chat.message') chatReports.push(event.chat);
    else if (event.type === 'profile.changed') settingsSeat.post({ kind: 'changed', key: 'profile', text: 'the scene profile was changed' });
  });
  // THE SECOND BRAIN: the Data Scientist owns the
  // notes, the notebook and their index in the memory file; the daemon's recorder keeps the record. One factory
  // (memory/secondBrain/index.ts): its gate is the Data Scientist's hand, its queue the passes and the Brain's jobs.
  const dataAllow = (): boolean => { if (!agentUsage.allow('data', DATA_BUDGET.callsPerHour)) return false; agentUsage.record('data'); return true; };
  // "ASK-MEMORY recent": the session digests read from the record, with no data-CLI call.
  const memoryDigests = (sessionId: string | null, sinceAt: number) => recording?.summariesSince(sessionId, sinceAt, MEMORY_RECENT_DIGESTS_MAX) ?? [];
  let dataSeatPost: ((report: { kind: string; key?: string; text: string }) => void) | null = null;
  const secondBrain = createSecondBrain({
    dataDir: settings.dataDir,
    roots: () => ({ notes: knowledge.notes(), notebook: knowledge.notebook() }),
    store: () => recording?.store() ?? null,
    reader: () => recording?.reader ?? null,
    submit: (prompt) => cliPool.submit('data', prompt),
    submitVoice: dataVoiceSubmit(cliPool),
    isOn: () => { const p = activePersona(); return !!p && isOn(p.id); },
    allow: dataAllow,
    report: (report) => dataSeatPost?.(report),
    // THE RETURN PATH (contracts/src/returnPath.ts): the Brain's own notes job comes back against its request, as a turn.
    result: brainBus.returnDoorFor('data').result,
    markers: activeMarkers,
    // The data CLI's two timers (Settings → General → brain), read fresh at every tick; a bad value is clamped on read.
    timers: () => { const t = readDataCliTimers(settingsStore.get().dataCli); return { passEveryMs: t.passEveryMin * 60_000, digestEveryMs: t.digestEveryMin * 60_000 }; },
    // The session digest (it replaced the hourly digest): the owner is taken when the job starts, so an answer that
    // lands after that stream ended, or after another began, is still filed under the stream it describes.
    digest: {
      owner: () => recording?.summaryOwner() ?? { sessionId: null },
      previous: (owner) => (owner.sessionId ? recording?.store().newestSummary(owner.sessionId)?.text ?? null : null),
      save: (text, owner) => recording?.saveSummary(text, owner, activeMarkers(), DIGEST_MAX_CHARS) ?? false,
    },
    // The Second brain tab: where it all lives (the Nakama folder) and the companion General describes.
    home: () => knowledge.root(),
    companion: companionSeed,
    // The lists that show the notes read a file the gate wrote without a restart.
    changed: async (root, rel) => { if (root === 'notes') await memory.adopt(rel); else { await notebook.owner.rescan(); await memory.refreshShown(); } },
    reopened: async () => { await memory.reopen(); await notebook.owner.rescan().catch(() => undefined); },
    log: (fields, message) => logger.info(fields, message),
    // A notebook folder's rename or delete is the notebook store's own work, run by the gate after both confirmations.
    notebookFolders: {
      files: (path) => notebook.owner.folderFiles(path),
      remove: (path) => notebook.owner.deleteFolder(path),
      rename: (from, to) => notebook.owner.renameFolder(from, to),
    },
  });
  await boot.time('secondBrain.start', () => secondBrain.start()).catch((err: unknown) => logger.warn({ err: String(err) }, 'the second brain did not start: the notes are not indexed'));
  // The data seat: `recall` reads Nakama's record, the same read-only asks as before (memory/brainQuery), now a row.
  const dataSeat = joinSeat({
    id: DATA_SEAT, source: 'data', checksIn: true, // the data CLI is briefed at On and must check in (brain/spoolUp.ts)
    role: {
      is: 'the data side of this companion',
      tasks: 'keep the long-term record of viewers and sessions, keep the notes and the user\'s notebook (you are the only hand on them, through the operation lines of your spellbook), and answer what the brain asks',
      reports: 'what the record holds, when asked, and what each notes job did',
      book: secondBrain.bookBrief('data'),
    },
    calls: {
      // `notes_job`: the Brain hands a notes job over on the streamer's word. Taken at once;
      // its result comes back as this seat's report.
      [NOTES_JOB_CALL]: ({ words, request }) => secondBrain.scientist.ask(words, request?.id),
      // `notes_confirm`: the streamer's spoken yes to a parked folder change. The bus runs it only from the
      // streamer's voice; the app's pop-up is the other half.
      [NOTES_CONFIRM_CALL]: ({ words }) => secondBrain.folders.confirmSpoken(words),
      // `notes_learn` (the learning loop): the streamer asks the companion to learn from the stream. Like every seat
      // call, the bus runs it only on a turn the streamer's voice began; the result comes back on the return path.
      [NOTES_LEARN_CALL]: ({ request }) => secondBrain.scientist.learnSpoken(request?.id),
      recall: async ({ words }) => {
        const ask = parseMemoryAsk(`ASK-MEMORY ${words}`);
        if (!ask || !recording) return null;
        return answerMemoryAsk(recording.reader, ask, { sessionId: recording.summaryOwner().sessionId, now: Date.now() },
          { sessionHistory, digests: memoryDigests, note: (why) => logger.info({ evt: 'memory.ask-unanswered', why }, 'A memory ask about an earlier session could not be read.') });
      },
      // `ask_data` (brain topology S1): one Data CLI turn on the Brain's question, beside what the record holds for the
      // viewer it names. Within the Data Scientist's hourly budget.
      [HELPER_QUESTION_CALL]: dataQuestionCall({
        submit: (prompt) => cliPool.submit('data', prompt),
        record: async (viewer) => {
          const ask = parseMemoryAsk(`ASK-MEMORY viewer ${viewer}`);
          return ask && recording ? answerMemoryAsk(recording.reader, ask, { sessionId: recording.summaryOwner().sessionId, now: Date.now() }, { sessionHistory, digests: memoryDigests }) : null;
        },
        markers: activeMarkers,
        allow: dataAllow,
      }),
    },
    // Chat's briefs to Data (a flagged chatter): kept on the bus's record; the data CLI is not woken for one.
    briefs: (message) => logger.info({ evt: 'data.brief', id: message.id, from: message.from, chars: message.body.length }, 'The Data Scientist took a brief from Chat.'),
  });
  dataSeatPost = (report) => { dataSeat.post(report); };
  // A stream's end is the Data Scientist's consolidation job.
  bus.subscribe((event) => { if (event.type === 'stream.session.stopped') secondBrain.scientist.sessionEnded(event.session.id, event.session.startedAt); });
  // The learning loop's wind-down: the active companion turned Off is a learning pass over what is new (none when
  // nothing was saved since the last one).
  bus.subscribe((event) => { if (event.type === 'persona.state' && event.state === 'stopped' && event.personaId === activePersona()?.id) secondBrain.scientist.learn('wind-down'); });
  // The stream summary is a report too: posted when it changed, never repeated.
  const streamSeat = joinSeat({ id: 'stream', source: 'data' });
  let summarySent = '';
  const summaryReport = async (): Promise<string | null> => {
    const summary = (recording?.newestSummary()?.text ?? '').replace(/\s+/g, ' ').trim();
    // From a `data` seat: it rides the streamer's own turns only, as it always did, never a reply to a viewer.
    if (summary && summary !== summarySent) { summarySent = summary; streamSeat.post({ kind: 'summary', key: 'summary', text: summary.length > 230 ? `${summary.slice(0, 230).replace(/\s+\S*$/, '')}…` : summary }); }
    return null; // nothing rides every turn any more
  };

  // Spoken streamer↔co-host conversation (s-voice-in-convo): Studio mic → the pool's
  // conversation role (the main CLI stays free for chat/alerts — audience first) → the
  // brain's gated say path (so replies serialize with alerts on one mouth).
  // The spool-up in flight (or the last one): started at On beside the brain's own warm-up turn.
  let spooling: Promise<unknown> = Promise.resolve();
  // The one briefer of the helper seats (brain topology S1): the spool-up at On, and the re-brief of a seat whose CLI
  // came back. Data is a pool role; Chat is the persona's own CLI, briefed through the dispatcher's text turn. The
  // Brain checks in by its own warm-up turn.
  const chatRole = chatRoleTurn({ drafter: { draft: (id, prompt, opts) => dispatcher.draft(id, prompt, opts) }, personaId: () => { const p = activePersona(); return p && isOn(p.id) ? p.id : null; } });
  const seats = seatBriefer({
    bus: brainBus,
    // The chat helper is briefed only while the chat module runs: a non-streamer, or a streamer off air,
    // never has it started. Read at each spool-up, so a flip of streaming now is followed at the next On.
    get seats() { return modules.isActive(MODULE_IDS.chatWatcher) ? [{ id: CHAT_SEAT, role: 'chat' }, { id: DATA_SEAT, role: 'data' }] : [{ id: DATA_SEAT, role: 'data' }]; },
    elsewhere: [BRAIN_SEAT],
    submit: (role, prompt, o) => (role === 'chat' ? chatRole(prompt, o) : cliPool.submit(role, prompt, o)),
  });
  // The spellbook as the Brain is briefed on it now: pure, no folder is written here. Null with no companion manifest yet.
  let spellWritten = '';
  const spellState = () => {
    const c = spellCompanion;
    if (!c || c.id !== chosenSpecies()) { void loadSpellCompanion(); return null; }
    const claude = brainIsClaude();
    const chapters = skillChapters(buildSpellbook(c.manifest, { ...SPELL_SURFACE, locks: connectorHealth.locks() }), { ...(claude ? { notesFolder: brainNotesRoot() } : {}), folders: { notebook: brainNotesRoot(), notes: knowledge.notes() } });
    const root = join(settings.dataDir, SPELLBOOK_SKILLS_DIR);
    return { id: c.id, root, chapters, text: spellbookBrief(chapters, claude ? skillFolderOf(root, c.id) : undefined) };
  };
  // THE BRIEF FLAG (avatar/briefFlag.ts): each input the Brain's brief is built from, by the name the widget shows.
  const briefFlag = new BriefFlag({
    isOn: () => { const p = activePersona(); return !!p && isOn(p.id); },
    sources: {
      companion: () => chosenSpecies() ?? '',
      spellbook: () => spellState()?.text ?? '',
      connections: () => JSON.stringify(connectorHealth.locks()),
      'notes folder': () => brainNotesRoot(),
      'second brain': () => secondBrain.general.block(),
      persona: () => { const p = activePersona(); return p ? JSON.stringify([p.id, effectiveBrain(p, settingsStore.get().companionCli)]) : ''; },
    },
  });
  const conversation = new ConversationService({
    pool: cliPool,
    speak: (text, voice, sayId) => brain.sayConversationReply(text, voice, sayId),
    show: (line) => brain.showConversationReply(line), // the whole reply once, for the desktop reply panel (never spoken)
    thinking: (on) => brain.setConversationThinking(on),
    latency: avatarLatency, // converse_turn shows up beside say_to_audio in diagnostics
    fillerAcks: () => fillerAcksOn(settingsStore.get()), // off unless turned on
    canSpeak: () => avatarHub.connected, // the greeting at On says so when no window can speak it
    // Memory is the skill book's `recall` row on the data seat (above): one way to ask, not two.
    bus: brainBus,
    gate: turnGate,
    notebook: nb.dep, // the block and the clock; the spoken turn's token is minted inside the service
    // The spellbook as skill folders: the selected companion's book, written to <dataDir>/spellbook and
    // listed in the Brain's boot brief. A Claude Brain reads the folders and writes its notes itself.
    // Built at On from the chosen companion's manifest (held in memory), the connector locks and the Brain now; the
    // folders are written beside it, never waited on.
    // Read on every Brain turn since the brief goes once (a changed spellbook re-briefs the session), so the folders are
    // written only when the chapters changed, and once at each On (`spellWritten` is cleared by the warm-up's begin).
    spellbook: () => {
      const s = spellState();
      if (!s) return '';
      const key = JSON.stringify([s.id, s.chapters]);
      if (key !== spellWritten) {
        spellWritten = key;
        // One write at a time: a second On waits for the first write to end.
        spellWrites = spellWrites.then(() => writeSkillFolders(s.root, s.id, s.chapters)).then(() => undefined, (err: unknown) => { spellWritten = ''; logger.warn({ err: String(err) }, 'spellbook: the chapter folders were not written'); });
      }
      return s.text;
    },
    // The second brain's General (the Second brain tab): the pillars map and both About notes, as quoted facts.
    general: () => secondBrain.general.block(),
    brief: { begin: () => { spellWritten = ''; briefFlag.begin(); }, restart: () => briefFlag.restart(), answered: (turn, opts) => briefFlag.answered(turn, opts) },
    spool: () => spooling,
    // The self brief and the state line go up; the move line of the brain's own reply comes down.
    body: companionBody,
    // The WHERE line names the range in force and only the ranges this companion has.
    range: () => ({ inForce: sessionRange.current(), ranges: reachNow().ranges }),
    // The world picked in the Companion Studio and what OBS shows, as one fenced fact on the streamer's own turns.
    scene: (markers) => sceneFactBlock(sceneFact(obsScenes.snapshot(), settingsStore.get().streamerSetup), markers),
    // The viewer opinion: a viewer the streamer's own mic sentence names, with their stored history, read by code (the spoken turn only).
    viewerHistory: (sentence, markers) => { const db = recording?.store(); return db ? viewerHistoryLead(db, sentence, markers ?? activeMarkers()) : null; },
    context: summaryReport, // the summary goes up as a report when it changed; the room's chat lines ride `recent` below
    // The recent-context block: the stream window's chat and the streamer's heard lines, in the stream fence. A desktop
    // user has no chat, so it holds heard lines or nothing. Heard lines are read in memory; nothing is written.
    recent: new TurnContext({
      chat: () => streamChat(TURN_CONTEXT_CHAT_WINDOW_MS),
      heard: () => heardBook.recentHeard(TURN_CONTEXT_HEARD_WINDOW_MS),
      markers: activeMarkers,
    }),
    onTurn: (turn) => {
      agentUsage.record('brain'); // the brain on demand: one call per answered turn
    },
  });
  conversationRef = conversation;
  notebook.keeper.start(nb.reminders(conversation)); // a timed note is one turn of its own at the gate
  // THE RETURN PATH (docs/brain/return-path.md): a helper's result for a job the Brain handed over wakes a turn of its
  // own at the gate, as its sender's seat; one that found no turn is tried again, and rides the next spoken turn.
  const returnPath = new ReturnPath({
    onResult: (listener) => brainBus.onResult(listener),
    waiting: () => brainBus.resultsWaiting(),
    turn: (from) => conversation.helperResult(from),
    log: (fields, message) => logger.info(fields, message),
  });
  // The warm-up at persona On: one greeting turn through the conversation CLI, spoken once
  // by voice and never posted to chat; a failure is a plain line on the Personas card. Off forgets it.
  // The voice's part of the spool-up: Ready on the Personas card only once the voice really spoke.
  const voiceFirstLine = new VoiceFirstLine(bus);
  const warmup = new PersonaWarmup({
    activePersonaId: () => activePersona()?.id,
    isOn,
    // On: every other CLI of the persona gets its role brief and checks in while the brain's own CLI warms up; the
    // greeting is spoken only when all of them answered (ConversationService.warmUp waits on `spool`).
    warmUp: (opts) => {
      // A real On only: a brain switch while On restarts the conversation CLI alone, and the others keep their briefs.
      const voicePersona = opts.greet ? activePersona()?.id : undefined;
      if (opts.greet) voiceFirstLine.on(voicePersona); // the spool-up now waits for the voice's first line
      if (opts.greet) spooling = seats.spoolUp();
      const result = conversation.warmUp(opts);
      // A warm-up that failed or spoke nowhere (no window, dropped) will never be heard: stop waiting for it.
      if (opts.greet) {
        result.then((r) => { if (!r.ok || !r.spoken) voiceFirstLine.silent(voicePersona); }, () => voiceFirstLine.silent(voicePersona));
      }
      return result;
    },
    publish: (event) => bus.publish(event),
  });
  bus.subscribe((event) => {
    if (event.type === 'persona.state' && (event.state === 'stopped' || event.state === 'error')) warmup.wentOff(event.personaId);
  });
  // Off ends the conversation; a safety refusal of the conversation CLI goes on the persona's page, and a refusal
  // at start turns the persona Off (personas/conversationWatch). Subscribed after the line above on purpose: the
  // warm-up hears a state first, so a refusal's line is set after any Off has been heard.
  watchConversation({
    bus,
    activePersonaId: () => activePersona()?.id,
    endConversations: (id) => cliPool.endConversations(id),
    safetyStop: (id, detail, kind) => warmup.safetyStop(id, detail, kind),
    turnOff: (id) => manager.save(id, { enabled: false }),
    warn: (fields, message) => logger.warn(fields, message),
  });
  // Idle "random thoughts" — shows a one-sentence thought ~per minute while idle
  // (s-idle-thoughts). Default OFF; toggled from the Studio. Template-fed (zero
  // tokens); the AI-batch refill seam is `thoughtDirector.enqueue()`.
  const thoughtDirector = new ThoughtDirector({ bus, hub: quietHubView(avatarHub, isQuiet), manager, hushed: () => hush.hushed() });

  // The profile's module set: chat, alerts and the OBS overlay are gates read where their work
  // happens; Streamer.bot and the companion brain have start/stop runtimes (settings/profileModules.ts).
  const modules = new ModuleRegistry();
  // The security layer, made ONCE: its one log and one config getter (Settings → Safety, read live) for every door —
  // alerts here, chat and commands in the dispatcher, the mic and the Safety routes in the server.
  const securityLayer = composeSecurityLayer(settingsStore);
  const sbClient = new SbClient({
    url: settings.streamerBot.url,
    password: sbPassword.value(),
    reconnectIntervalMs: settings.streamerBot.reconnectIntervalMs,
    bus,
    onChat: (event) => {
      if (!modules.isActive(MODULE_IDS.chatWatcher)) { chatStore.refused(event, 'chat-module-off'); return; }
      // Only publish on bus if the store actually accepted the event —
      // protects subscribers from duplicate SB-side emissions.
      const accepted = chatStore.push(event);
      if (accepted && !chatStore.isHidden(event)) bus.publish({ type: 'chat.message', chat: event });
    },
    onAlert: (alert) => {
      if (modules.isActive(MODULE_IDS.alerts)) bus.publish(alert);
    },
    onStream: (signal) => streamSessions.streamSignal(signal),
    security: securityLayer,
  });


  const moderationLog = createModerationLogSink({ logger, bus, audit: createModerationAuditFile() });
  const moderationGate = createModerationGate({
    secret: moderationSecret,
    execute: createModerationExecutor(sbClient),
    log: moderationLog.write,
    auditDown: moderationLog.auditDown,
  });

  const streamerBot = streamerBotRuntime(sbClient);
  registerProfileModules(modules, {
    streamerBot: streamerBot.runtime,
    companionBrain: {
      // On is a manual session choice; enabling a profile module never starts a persona.
      start: () => {},
      stop: () => manager.stopAll(),
    },
    // The window itself is the Tauri shell's (it polls /api/profile); this announces the switch.
    desktopPresenter: {
      start: () => bus.publish({ type: 'presenter.desktop', active: true }),
      stop: () => bus.publish({ type: 'presenter.desktop', active: false }),
    },
    choreographer: {
      start: () => {
        writeScript();
        choreoTimer = setInterval(writeScript, CHOREOGRAPHY_EVERY_MS);
      },
      stop: () => {
        if (choreoTimer) clearInterval(choreoTimer);
        choreoTimer = null;
      },
    },
  });
  // A refused link's spoken turn (road (a)): one Brain turn on code's fact, said by name through
  // the spoken-reply check, never posted. The only turn a viewer's act begins on the Brain; mentions are the Chat CLI's.
  const linkRefusalTurn = new LinkRefusalTurn({
    linkTurn: (refusal) => conversation.linkRefusalTurn(refusal),
    say: (text, opts) => brain.sayBrainReply(text, opts),
  });
  const profile = new ProfileService({ settings: settingsStore, modules, bus });

  // The watcher: a rule pass (no model call) decides whether a chat is worth waking the brain.
  const watcher = new Watcher({
    names: () => manager.list().flatMap(({ persona }) => [persona.name, persona.displayName]).filter((n): n is string => !!n),
    usage: agentUsage,
  });

  // Dispatcher closes the loop — it can call back into SB to post replies.
  const dispatcher: ChatDispatcher = new ChatDispatcher({
    canary,
    bus,
    manager,
    viewers: viewerStore,
    viewerRecall: (chat) => recording?.viewerRecall(chat) ?? null,
    sb: sbClient,
    botUsernames: settings.streamerBot.botUsernames,
    sendAsBot: () => settingsStore.get().streamerBot.sendAsBot === true,
    watch: watcher,
    isHidden: (chat) => chatStore.isHidden(chat),
    onAllowedLine: (chat) => streamStats.addAllowedChat(chat),
    security: securityLayer,
    // The brain topology (S2): chat is the Chat CLI's, never the Brain's. While the companion is On the Chat CLI also
    // takes unmentioned questions, a mention waits instead of dropping, and a reply worth knowing is briefed as data.
    companion: { on: (id) => activePersona()?.id === id && isOn(id) },
    briefs: chatBriefs,
    // A refused link within the limit is one Brain turn that names the viewer and code's fact, said aloud while the
    // companion is On: never the line.
    // Each viewer's count of refused links is kept on their row in the record.
    ...(recording ? { keptLinkStrikes: recording.linkStrikes, viewerRoles: recording.viewerRoles, firstLine: recording.firstLine } : {}),
    onLinkRefused: (refusal) => {
      const p = activePersona();
      if (!p || !isOn(p.id)) return;
      void linkRefusalTurn.linkRefused(p.id, refusal);
    },
  });

  // Ruling V-T: worker cold starts are LT1 load steps; speech latencies share the hub's tracker.
  // Dev events: only when NAKAMA_DEV_EVENTS_PORT names a port; otherwise null and nothing is built.
  const devEvents = devEventsFromEnv();
  if (devEvents) avatarHub.observeSay(devEvents.sayObserver); // the voice-out events, by say id (diagnostics/devEvents/voiceOut.ts)
  const voiceService = new VoiceService(undefined, undefined, { latency: avatarLatency, loadStep: (step) => loadTimeline.record(step),
    ...(devEvents ? { voiceIn: devEvents.voiceIn } : {}) });
  // A retired stored voice becomes the Pocket voice the streamer hears, once, before the studio reads it.
  // The catalog is read only when a retired id is found; an unreadable one writes nothing and logs an error.
  await boot.time('personas.voiceMigrate', () => migrateRetiredVoices({
    store: personaStore,
    catalog: () => voiceService.catalog(),
    log: (m) => logger.info(m, `persona voice migrated: ${m.from} -> ${m.to}`),
  })).catch((err: unknown) => logger.error({ err }, 'persona voice migration failed; nothing was written'));

  const cleanup = (): void => {
    obsScenes.stop();
    offObsProfile();
    offConnectorHealth();
    sbClient.stop();
    streamSessions.dispose(); // before the personas stop: shutdown is not a stream's end
    manager.stopAll();
    cliPool.stopAll(); // every role CLI + the pool's idle sweep
    sessionTranscript.dispose(); // everything held is written, and each session's file is closed
    secondBrain.stop(); // no job is added or started once the file is about to close
    recording?.close(); // last of the savers: the personas' final lines are in, and the file is closed cleanly
    avatarChannel.dispose();
    void notebook.dispose();
    void voiceService.stop(); // release library workers on daemon shutdown
    clearInterval(bedtimeTimer);
    chatReports.stop();
    returnPath.stop();
    chatBriefs.dispose();
    void timelineSave?.flush();
  };

  // The scene look (the skill book's `look` row): one small picture of OBS's program scene, only when the streamer
  // asks, described by a one-shot call of the persona's CLI that can only read that picture (brain/sceneLookSeat.ts).
  // The brain gets the words, never the picture. A picture left by a crash is swept at boot. Once described, the
  // picture is moved to its one home, <dataDir>/screenshots/obs/<day>/ (stream/obs/screenshotHome.ts), shown in Settings;
  // the "keep the last N days" prune runs now and once a day.
  const sceneLooks = join(settings.dataDir, 'scene-look');
  void clearSavedLooks(sceneLooks);
  const screenshots = screenshotsRoot(settings.dataDir);
  const screenshotPrefs = await ScreenshotPrefsStore.load(settings.dataDir);
  const pruneScreenshots = () => void pruneDays(screenshots, screenshotPrefs.get().keepDays, Date.now());
  pruneScreenshots();
  // Unref'd and never cleared: it holds no process open, and reading it from shutdown (defined above) would be a TDZ.
  setInterval(pruneScreenshots, PRUNE_EVERY_MS).unref();
  const sceneLooker = new SceneLooker({ width: () => screenshotPrefs.get().lookWidth, connection: () => ({ url: `ws://127.0.0.1:${settingsStore.get().obs?.port ?? OBS_DEFAULT_PORT}`, password: keys.get(OBS_PASSWORD_KEY) }) });
  joinSeat({
    id: OBS_SEAT, source: 'data',
    calls: whenUp(connectorHealth, OBS_SEAT, {
      look: sceneLookCall({
        look: () => sceneLooker.lookAtScene(), dir: () => sceneLooks,
        keep: (path, look) => keepLook(path, screenshots, look.takenAt, look.scene),
        // A Claude Brain reads the picture itself from its screenshots home: no describer is started.
        direct: () => brainIsClaude(),
        // The persona's own brain (its `brain`, else the Settings choice), never `cli.command` alone: a Codex brain
        // gets the Codex describer, with its model and effort.
        describe: printDescriber({ cli: () => {
          const persona = activePersona();
          if (!persona) return null;
          const brain = effectiveBrain(persona, settingsStore.get().companionCli);
          return { command: companionLaunch(persona.cli, brain).command, model: brain?.model ?? undefined, effort: brain?.effort ?? undefined };
        } }),
      }),
    }),
  });
  // The OBS walls: where the overlay's source sits in the scene OBS shows, read once at each scene change.
  const overlayWalls = new OverlayWalls({
    connection: () => ({ url: `ws://127.0.0.1:${settingsStore.get().obs?.port ?? OBS_DEFAULT_PORT}`, password: keys.get(OBS_PASSWORD_KEY) }),
    overlayUrl: `http://${settings.host}:${settings.port}/overlay/avatar`,
    shown: (part) => companionBody.shown(part),
  });
  const obsScenes = new ObsScenes({
    connection: () => ({ url: `ws://127.0.0.1:${settingsStore.get().obs?.port ?? OBS_DEFAULT_PORT}`, password: keys.get(OBS_PASSWORD_KEY) }),
    // The OBS connection is opened only while the streamer's connections are wanted (the three facts), and
    // `profile.changed` reconnects it at once, which closes it when they no longer are.
    enabled: () => profile.streaming(),
    // A browser source showing one of this daemon's overlay pages is named in the live list as that overlay.
    overlayBase: `http://${settings.host}:${settings.port}`,
    mapping: () => settingsStore.get().obsScenes,
    energies: () => settingsStore.get().obsSceneEnergies,
    publish: snapshot => { bus.publish({ type: 'obs.scene', snapshot }); sceneEnergy.apply(snapshot); overlayWalls.scene(snapshot); },
    logUnmapped: scene => logger.info({ scene }, 'OBS scene has no behaviour mapping; using current preferences'),
  });
  const offObsProfile = bus.subscribe(event => {
    if (event.type !== 'profile.changed') return;
    obsScenes.reconnect();
    // A switch moves the facts (streaming now, set up), and the brief's user line says whether they stream.
    void refreshUserBriefs().catch((err: unknown) => logger.warn({ err: String(err) }, 'the user line was not written into the persona briefs'));
  });
  const offConnectorHealth = watchConnectorHealth(bus, connectorHealth);

  // The plugin door: its grants are read closed and reset to companion at every start;
  // connect.md is written by the routes at start and whenever its text changes.
  const pluginDoor = await DoorStore.open({ file: join(settings.dataDir, PLUGIN_GRANTS_FILE) });
  const doorFloor = () => {
    const mouth = avatarHub.sayBusy();
    return { userSpeaking: turnGate.busy, userTurnOpen: turnGate.busy, laneBusy: mouth.speaking || mouth.queued > 0, quiet: isQuiet() };
  };
  const app = await boot.time('server.build', () => buildServer({
    pluginDoor: {
      store: pluginDoor,
      connectFile: join(settings.dataDir, CONNECT_FILE),
      // What the door's six tools read, and its mouth: an agent's line is spoken on the companion's say lane.
      mouth: new PluginMouth({ speak: (text) => brain.sayPluginLine(text), floor: () => doorFloor() }),
      readings: {
        body: companionBody,
        book: () => brainBus.book(),
        floor: () => doorFloor(),
        streaming: () => ({ obsConnected: obsScenes.snapshot().state === 'connected', streamerBotConnected: sbClient.connected }),
        updates: () => readAgentUpdates(settingsStore.get().conversation.agentUpdates),
      },
    },
    obsScenes,
    connectorLocks: () => connectorHealth.locks(),
    moderationGate,
    ...(moderationSecret ? { panelSecret: moderationSecret } : {}),
    moderationRead: {
      unprovenAttempts: moderationLog.unprovenAttempts,
      readActions: () => sbClient.readActions(),
    },
    alertRing,
    platformsRead: sbClient,
    canary,
    host: settings.host,
    port: settings.port,
    sbConnected: () => sbClient.connected,
    sbState: () => sbClient.connectionState,
    // The read-only OBS check: OBS's WebSocket port from Settings, the password from the secure key store.
    obs: obsSetup({
      settings: settingsStore,
      keys,
      overlayUrl: `http://${settings.host}:${settings.port}/overlay/avatar`,
      connectionChanged: () => obsScenes.reconnect(),
    }),
    sbSeen: () => ({
      state: sbClient.connectionState,
      lastError: sbClient.lastErrorMessage,
      url: settingsStore.get().streamerBot.url,
      passwordSet: sbPassword.isSet(),
    }),
    personas: personaStore,
    // The user's own settings: the name and the facts rewrite every persona's brief; the default persona is
    // served resolved (stored, else the active one, else the first created).
    user: {
      changed: refreshUserBriefs,
      defaultPersona: async () => defaultPersonaId({ stored: settingsStore.get().defaultPersona, personas: await personaStore.list(), personasDir, active: activePersona()?.id ?? null }),
      personaExists: async (id) => (await personaStore.list()).some((p) => p.id === id),
    },
    manager,
    sessionTranscript,
    chat: chatStore,
    personasDir,
    dispatcher,
    bus,
    beforeShutdown: cleanup,
    companionCli,
    brainSwitch,
    settings: settingsStore,
    companionPrefs: companionPrefsInForce,
    sessionEnergy,
    sessionDistance,
    sessionRange,
    reach,
    applySbConnection: (cfg) => streamerBot.applyConnection(cfg),
    profile,
    overlayActive: () => modules.isActive(MODULE_IDS.obsOverlay),
    memory: { store: memory, index: memoryIndex },
    knowledge: { holder: knowledge, settings: settingsStore, memory },
    notebook,
    secondBrain,
    screenshots: { root: screenshots, prefs: screenshotPrefs },
    record: {
      recording: () => recording,
      store: recordStore({ settings: settingsStore, dataDir: settings.dataDir, cloud: () => knowledge.status().flags.includes('cloud'), recording: () => recording }),
      page: async (sessionIndex) => (recording ? writeStreamPage({ reader: recording.reader, root: knowledge.notes(), sessionIndex, userName: normalizeUserName(settingsStore.get().userName) }) : null),
      wakeNames: async () => wakeNamesOf(await personaStore.list(), settingsStore.get().conversation?.wake?.heardAs),
    },
    wellbeing: {
      sample: async (at, idleMs, foreground) => {
        const said = presence.sample(at, idleMs, foreground);
        if (said) avatarHub.broadcast(said);
        await returns.sample(at, idleMs).catch((err: unknown) => logger.warn({ err: String(err) }, 'return script not saved'));
        return stretch.sample(at, idleMs);
      },
    },
    agents: {
      roles: AGENT_ROLES,
      usage: agentUsage,
      moduleActive: (id) => modules.isActive(id),
      smallModel: () => {
        const persona = activePersona();
        const cli = (persona ? effectiveBrain(persona, settingsStore.get().companionCli)?.cli : settingsStore.get().companionCli?.cli)
          ?? adapterForCommand(persona?.cli?.command ?? '')?.id;
        return cli ? tierModel('small', cli) : null;
      },
    },
    avatarHub,
    // What a renderer that connects mid-session needs: the last presence while fresh, and the script still playing.
    avatarGreetings: () => [presence.greeting(Date.now()), scripts.greeting()].filter((c): c is NonNullable<typeof c> => c !== null),
    thoughtDirector,
    // Idle thought cues by the AI: one turn of the persona's existing data seat, within its hourly budget, as the digest.
    thoughtBatch: {
      activeId: () => activePersona()?.id,
      ask: (prompt) => cliPool.submit('data', prompt),
      allow: () => { if (!agentUsage.allow('data', DATA_BUDGET.callsPerHour)) return false; agentUsage.record('data'); return true; },
    },
    conversation,
    companionBody, // the skill book's capabilities view and the stand-in brain's door (server/routes/brain.ts)
    brainBus, // the persona load state
    brainVoice: () => voiceFirstLine.state(),
    brainBrief: () => briefFlag.state(),
    securityLayer,
    warmup,
    cliPool,
    streamDir: streamDir(),
    ...(recording ? { streamSummary: () => recording.newestSummary() } : {}),
    entitlement: entitlementStore,
    voiceService,
    spokenHistory: new SpokenHistory(bus),
    loadTimeline,
    ...(devEvents ? { devVoice: devEvents.voiceIn } : {}),
  }));
  await voiceOutputRoutes(app, avatarHub, settingsStore, voiceService);
  // The trigger posts to the spoken-turn route in process, as a browser-free script would (loopback Host, no Origin).
  // A taken dev port is one warning and null (diagnostics/devEvents/compose.ts), never a failed boot.
  const devServer = devEvents ? await devEvents.open(voiceTurnTrigger({
    voice: voiceService,
    converse: async (text, trace) => ({ status: (await app.inject({ method: 'POST', url: '/api/avatar/converse', headers: { host: `127.0.0.1:${settings.port}` }, payload: { text, trace } })).statusCode }),
  }), replyTrigger({ ...devEvents.voiceIn, speak: (line, sayId) => brain.sayConversationReply(line, undefined, sayId) })) : null;
  if (devServer) app.addHook('onClose', () => devServer.close());
  try { await boot.time('server.listen', () => app.listen({ host: settings.host, port: settings.port })); }
  catch (error) { await devServer?.close(); throw error; }

  installShutdownHandlers(app, cleanup);
  // Warm every installed voice engine in the background (voice/startWarm.ts): the first spoken line is as fast as the
  // rest. Never awaited; a missing engine is one info line, and nothing is downloaded or installed.
  void warmInstalledVoices(voiceService).done;

  // Start the saved profile's modules. On streamer the SB client retries forever if SB isn't up
  // yet (first launch is "start Nakama, then start Streamer.bot"); desktop never connects it.
  await boot.time('profile.boot', () => profile.boot());
  await refreshUserBriefs().catch((err: unknown) => logger.warn({ err: String(err) }, 'the user line was not written into the persona briefs'));
  boot.since('ready', performance.timeOrigin);

  logger.info(
    {
      url: `http://${settings.host}:${settings.port}`,
      sbUrl: settings.streamerBot.url,
      profile: profile.current(),
    },
    'daemon ready',
  );
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'startup failed');
  process.exit(1);
});
