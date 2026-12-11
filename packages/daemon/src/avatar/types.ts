import type { LoadStepSource } from '@nakama/contracts/avatar';
export { type AvatarCommand, type AvatarConfig, type AvatarDiagEntry, type AvatarRenderConfig, type AvatarTelemetry, type CmdAction, type CmdAtmosphere, type CmdAutoAi, type CmdBehaviourScript, type CmdCamera, type CmdCompanionPrefs, type CmdCycle, type CmdExpress, type CmdFourthWall, type CmdFx, type CmdIntent, type CmdLocomote, type CmdLookAt, type CmdManeuver, type CmdMoodCycle, type CmdMove, type CmdPlay, type CmdPresence, type CmdPreview, type CmdProp, type CmdReset, type CmdSay, type CmdScene, type CmdSetIdle, type CmdSilence, type CmdStudio, type CmdStudioWatch, type CmdThink, type CmdVoiceWarm, type CompanionEnergy, type CompanionRange, defaultAvatarConfig, type EvtError, type EvtIntentDone, type EvtLatency, type EvtLoadStep, type EvtLog, type EvtPreview, type EvtReady, type EvtSayDone, type EvtSayPhrase, type EvtState, type EvtStudioLoad, type EvtStudioReaction, type EvtStudioState, type ListenReady, type LoadStepCache, type LoadStepDetail, type LoadStepSource, type ManeuverClip, type OverlayFraming, type SaySpoken, type SceneConfig, STUDIO_OP_NAMES, type StudioOpName, type StudioOpWire, type VoiceConfig } from '@nakama/contracts/avatar';
/**
 * Avatar control protocol + config types. The renderer (the three.js overlay in the
 * free `lite` tier, Unity sidecar in `balanced/ultra`) is a swappable executor:
 * it speaks this one JSON line protocol over the daemon's `/avatar` WebSocket.
 * See docs/engine/AVATAR_ARCHITECTURE.md §5–6.
 */

/** Built-in alert lines (a persona's `alertVoice` overrides per kind). */
export const DEFAULT_ALERT_VOICE: Record<string, string> = {
  follow: 'Thanks for the follow, {user}!',
  sub: 'Welcome to the crew, {user}! Thanks for the sub!',
  resub: 'Thanks for resubbing, {user}!',
  giftsub: 'Gift subs?! You are a legend, {user}!',
  raid: 'Raid! Welcome in, {user} and crew!',
  cheer: 'Thanks for the bits, {user}!',
  kicks: 'Thanks for the Kicks, {user}!',
  member: 'Welcome to the members, {user}!',
  superchat: 'Thank you for the super chat, {user}!',
  host: 'Thanks for the host, {user}!',
};

// ─── Control protocol: daemon → renderer (commands / intents) ───────────────

// ─── Control protocol: renderer → daemon (telemetry / logs) ─────────────────

export const LOAD_STEP_SOURCES: readonly LoadStepSource[] = ['overlay', 'studio', 'daemon', 'shell'];

// ─── Observability ──────────────────────────────────────────────────────────

