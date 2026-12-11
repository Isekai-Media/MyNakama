import type { StudioOp } from '../lib/previewBridge.ts';
import type { SocketKind } from '../avatar/preview/socketKind.ts';
import type { StartQuestion } from '@nakama/contracts/cli';
import type { AvatarCommand as WireAvatarCommand, AvatarTelemetry, EvtLoadStep, LatencyStats, ManeuverClip } from '@nakama/contracts/avatar';
import { daemonHttpUrl, daemonWsUrl } from '../lib/daemon.ts';
import { HEARD_ROUTE, type HeardBody } from '@nakama/contracts/events';
import type { ConverseWake, WakeContextLine } from '@nakama/contracts/brain';
import { WAKE_CONTEXT_MS } from '../voice/wakeGate.ts';
import { composePropPlacements, type SceneSlot, type PropToPlace } from '../avatar/renderer/props.ts';

// Re-export so SceneMeta consumers (AvatarOverlay / Studio) can type a world's prop slots.
export type { SceneSlot };

/**
 * A command as a page builds it: the contract's command with the protocol version optional, because a local preview
 * command never crosses the socket and `postAvatarCommand` stamps the version on the ones that do.
 */
type Unversioned<C> = C extends { v: 1 } ? Omit<C, 'v'> & { v?: 1 } : never;
/**
 * The daemon relays an atmosphere preset, a world's scene and its props without reading them, so the contract types
 * them as open records. The pages and the renderer that write and read them know their shapes, declared below.
 */
type RendererShapes<C> =
  C extends { cmd: 'atmosphere' } ? Omit<C, 'preset'> & { preset: AtmospherePreset }
  : C extends { cmd: 'scene' } ? Omit<C, 'scene' | 'props'> & { scene?: SceneMeta; props?: ScenePropItem[] }
  : C;
export type AvatarCommand = RendererShapes<Unversioned<WireAvatarCommand>>;

export type { ManeuverClip };

export type { LoadStepSource, LoadStepCache, LoadStepDetail, AvatarTelemetry, LatencyStats, AvatarDiagEntry } from '@nakama/contracts/avatar';
/** One timed load step: one `run` per page load, a dotted `step`, `durationMs` finite and never negative. */
export type LoadStep = EvtLoadStep;

export interface AvatarState {
  connected: boolean;
  /** Authoritative destination; absent on older daemons, never inferred from a renderer count. */
  audioOwner?: { id: string; source: string } | null;
  renderers: Array<{ id: string; source: string; since: number }>;
  lastReady: AvatarTelemetry | null;
  lastState: AvatarTelemetry | null;
  /** Round-trip latency stats by metric (e.g. say_to_audio, event_to_reaction). */
  latency?: Record<string, LatencyStats>;
}

// ─── Shared asset library, as the daemon's library routes list it ──

/** A prop to place in the scene (geometry url + transform + interaction anchors). */
interface ScenePropItem {
  id?: string;
  url: string;
  pos?: [number, number, number];
  facing?: number;
  anchors?: Array<{ id?: string; type?: string; pos?: [number, number, number]; facing?: number; clip?: string }>;
  /** Explicit collision footprint (`collision: { solid, radius }` in the prop's own file).
   *  Absent → the engine infers solidity + radius from the prop's bbox. */
  collision?: { solid?: boolean; radius?: number };
  /** The clip a prop plays when it has no companion behaviour (prop.json `defaultClip`). */
  defaultClip?: string;
  /** A companion's creature card (prop.json `creature.card`, e.g. creature.json beside prop.glb). */
  creatureUrl?: string;
}

/** The URL of a library prop's creature card, when its prop.json names one (`creature.card`). */
export function creatureCardUrl(propId: string | undefined, meta: Record<string, unknown> | undefined): string | undefined {
  const card = (meta?.creature as { card?: unknown } | undefined)?.card;
  if (!propId || typeof card !== 'string' || !/^[\w.-]+\.json$/.test(card)) return undefined;
  return avatarAssetUrl(`props/${propId}/${card}`);
}

export type { OverlayFraming } from '@nakama/contracts/avatar';

/** One light in an atmosphere preset (engine builds the three.js light). */
interface AtmosphereLight {
  type: 'dir' | 'point' | 'spot' | 'ambient' | 'hemi';
  color?: string;
  /** hemi only: sky/ground colors. */
  sky?: string;
  ground?: string;
  intensity?: number;
  /** point/spot world position. */
  position?: [number, number, number];
  /** dir/spot travel direction. */
  dir?: [number, number, number];
  /** spot/dir target point. */
  target?: [number, number, number];
  /** spot cone half-angle (radians). */
  angle?: number;
}

/** A lighting/sky preset: one of the renderer's built-in presets (the library has no atmospheres since the V1 cut). */
export interface AtmospherePreset {
  name?: string;
  sky?: 'transparent' | 'color';
  skyColor?: string;
  /** global intensity multiplier. */
  exposure?: number;
  /** add a cool back/rim light to separate the avatar from the background. */
  rimLight?: boolean;
  lights?: AtmosphereLight[];
  /** Ultra/premium feature — gated (labeled) in the lite tier. */
  pro?: boolean;
}

/** Subset of a world's scene.json the pages read (the v1 avatar-world fields, nav bounds and points of interest, left with its path, 2026-12-10). */
export interface SceneMeta {
  name?: string;
  sky?: 'transparent' | 'skybox' | 'color';
  skyColor?: string;
  spawn?: { pos?: [number, number, number]; facing?: number };
  camera?: { mode?: 'portrait' | 'full' | 'orbit' | 'birdseye'; target?: [number, number, number]; radius?: number };
  /** Named placement slots for separate prop instances (s-prop-system); absent → row. */
  propSlots?: SceneSlot[];
}

export interface LibraryWorld {
  id: string;
  name: string;
  rel: string;
  sky: string;
  tier: string;
  thumbRel?: string;
  meta: SceneMeta & Record<string, unknown>;
}

export async function getAvatarWorlds(
  signal?: AbortSignal,
): Promise<{ root: string; worlds: LibraryWorld[] }> {
  const res = await fetch(daemonHttpUrl('/api/avatar/library/worlds'), { signal });
  if (!res.ok) throw new Error(`avatar worlds ${res.status}`);
  return (await res.json()) as { root: string; worlds: LibraryWorld[] };
}

export interface LibraryProp {
  id: string;
  name: string;
  rel: string;
  category?: string;
  anchors: Array<Record<string, unknown>>;
  thumbRel?: string;
  meta: Record<string, unknown> & { tier?: string };
}

export async function getAvatarProps(
  signal?: AbortSignal,
): Promise<{ root: string; props: LibraryProp[] }> {
  const res = await fetch(daemonHttpUrl('/api/avatar/library/props'), { signal });
  if (!res.ok) throw new Error(`avatar props ${res.status}`);
  return (await res.json()) as { root: string; props: LibraryProp[] };
}

/** Compose prop placements for a scene: drop chosen props into the world's scene.json
 *  `propSlots` (slot-aware), else a centered row to the avatar's side (v1 fallback).
 *  Pure logic lives in avatar/props.ts; this resolves library ids → urls + collision/tags. */
export function placeProps(props: LibraryProp[], ids: string[], slots?: SceneSlot[]): ScenePropItem[] {
  const chosen = ids.map((id) => props.find((p) => p.id === id)).filter(Boolean) as LibraryProp[];
  const toPlace: PropToPlace[] = chosen.map((p) => ({
    id: p.id,
    url: avatarAssetUrl(p.rel),
    anchors: p.anchors as PropToPlace['anchors'],
    // explicit collision metadata + slot-matching tags from prop.json, when declared
    collision: (p.meta as { collision?: { solid?: boolean; radius?: number } }).collision,
    tags: (p.meta as { tags?: string[] }).tags ?? (p.category ? [p.category] : []),
  }));
  return composePropPlacements(toPlace, slots);
}

/** URL to stream any library asset (world/prop/companion file) by its library-relative path. */
export function avatarAssetUrl(rel: string): string {
  return daemonHttpUrl(`/api/avatar/library/asset?rel=${encodeURIComponent(rel)}`);
}

/** The control channel for one renderer; its kind (`source`) is how the daemon tells the OBS source from the studio's preview. */
export function avatarWsUrl(source: SocketKind): string {
  return daemonWsUrl(`/avatar?source=${source}`);
}

export async function postAvatarCommand(cmd: AvatarCommand): Promise<{ ok: boolean; renderers: number }> {
  const res = await fetch(daemonHttpUrl('/api/avatar/command'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ v: 1, ...cmd }),
  });
  if (!res.ok) throw new Error(`avatar command ${res.status}`);
  return (await res.json()) as { ok: boolean; renderers: number };
}

/** Voice override for a preview alert — speak it in the audition voice, not the saved one. */
export interface AlertVoiceOverride {
  provider?: 'web-speech' | 'local' | 'cloud';
  voiceId?: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  fx?: string;
}

/** Inject a test alert → goes through the daemon avatar BRAIN (the real path). Pass `voice` to
 *  preview it in the currently-auditioned voice instead of the persona's saved voice. */
export async function postAvatarAlert(
  kind: string,
  // speak: false plays the body reaction and speaks no line (the studio's silent test lines).
  opts?: { platform?: string; user?: string; params?: Record<string, unknown>; voice?: AlertVoiceOverride; speak?: boolean },
): Promise<void> {
  const res = await fetch(daemonHttpUrl('/api/avatar/alert'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, ...opts }),
  });
  if (!res.ok) throw new Error(`avatar alert ${res.status}`);
}

/** Ask every renderer for a maneuver (the studio's Roll and Flip); the engine's answer is in the readout. */
export async function postAvatarManeuver(clip: ManeuverClip): Promise<void> {
  const res = await fetch(daemonHttpUrl('/api/avatar/maneuver'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clip }),
  });
  if (!res.ok) throw new Error(`avatar maneuver ${res.status}`);
}

/** One spoken conversation turn (Studio mic → conversation CLI). Resolves with the
 *  persona's reply once decoded — the say is already on its way to the avatar. Pass
 *  `voice` (the currently-auditioned picker voice) so the reply speaks in it — switching
 *  Picking a Pocket voice in the Studio changes the conversation voice live, no save.
 *  `trace` is the dev-event trace of the heard sentence (dev events on only); the daemon
 *  joins the turn by it. Absent, the body is exactly as before. */
export async function postConverse(
  text: string,
  voice?: AlertVoiceOverride,
  trace?: string,
  wake?: ConverseWake,
): Promise<{ ok: boolean; reply?: string; skipped?: boolean; error?: string; asked?: boolean }> {
  const res = await fetch(daemonHttpUrl('/api/avatar/converse'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    // `wake` only on a woken ask: with wake mode off the body is exactly as before.
    body: JSON.stringify({ text, voice, ...(trace ? { trace } : {}), ...(wake ? { wake } : {}) }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean; reply?: string; skipped?: boolean; error?: string; asked?: boolean;
  };
  if (!res.ok) return { ok: false, error: body.error ?? `converse ${res.status}` };
  return { ok: body.ok ?? false, reply: body.reply, skipped: body.skipped, error: body.error, ...(body.asked === true ? { asked: true } : {}) };
}

/** Wake mode: a sentence the mic heard and did not send (no call, or a cancel). Saved only, never a turn. A daemon
 *  that refuses or cannot be reached is `false`: the row is lost, the conversation goes on. */
export async function postHeard(heard: HeardBody): Promise<boolean> {
  try {
    const res = await fetch(daemonHttpUrl(HEARD_ROUTE), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(heard) });
    return res.ok;
  } catch { return false; }
}

/**
 * THE one place a wake's context is built: the ids of the heard sentences of the `WAKE_CONTEXT_MS` before the wake,
 * oldest first. Ruling W5 (the security read, 2026-11-02): the page sends ids ONLY, never the words; the daemon reads
 * the rows it saved by these ids and drops any it did not save as heard.
 */
export function wakeContext(heard: readonly WakeContextLine[], wakeAt: number): string[] {
  return heard.filter(line => line.heardAt >= wakeAt - WAKE_CONTEXT_MS && line.heardAt <= wakeAt)
    .sort((a, b) => a.heardAt - b.heardAt).map(line => line.heardId);
}

/** Mouth ground-truth: is the avatar speaking (or lines queued)? Polled by the
 *  conversation mic to reopen exactly when audio ends (accurate echo-suppression). */
export async function getAvatarSpeaking(signal?: AbortSignal): Promise<{ speaking: boolean; queued: number }> {
  const res = await fetch(daemonHttpUrl('/api/avatar/speaking'), { signal });
  if (!res.ok) throw new Error(`speaking ${res.status}`);
  return (await res.json()) as { speaking: boolean; queued: number };
}

/** Every CLI Nakama runs, role-labeled + metric'd (the Overview "CLIs" panel). */
export interface CliInfo {
  personaId: string;
  cliId: string;
  /** 'main' (chat/alerts) or a pool role ('conversation', 'data', …). */
  role: string;
  label: string;
  state: string;
  pid?: number;
  bytes: number;
  command?: string;
  /** Pool-role latency metrics (absent on the main CLI). */
  turns?: number;
  lastMs?: number;
  avgMs?: number;
  queued?: number;
  /** The question this CLI asks the user at start, while it is up (a Brain's held session): what the pages point at. */
  question?: StartQuestion;
}

export async function getClis(signal?: AbortSignal): Promise<{ clis: CliInfo[] }> {
  const res = await fetch(daemonHttpUrl('/api/clis'), { signal });
  if (!res.ok) throw new Error(`clis ${res.status}`);
  return (await res.json()) as { clis: CliInfo[] };
}

/** Pre-spawn a role CLI (fire-and-forget) — e.g. warm 'conversation' when the mic
 *  toggles on, so the first turn doesn't pay spawn+boot while the user is talking. */
export async function postWarmCli(role: string): Promise<void> {
  await fetch(daemonHttpUrl('/api/clis/warm'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ role }),
  }).catch(() => undefined);
}

/** Live renderer connections (OBS overlays + Studio previews) on the daemon hub. */
export async function getAvatarState(signal?: AbortSignal): Promise<AvatarState> {
  const res = await fetch(daemonHttpUrl('/api/avatar/state'), { signal });
  if (!res.ok) throw new Error(`avatar state ${res.status}`);
  return (await res.json()) as AvatarState;
}

/** One dragon source: no OBS source is connected, so a studio op has nobody to drive (409 `not_live`). */
class NotLiveError extends Error {
  constructor() {
    super('no OBS source is connected');
    this.name = 'NotLiveError';
  }
}

/** Drive the OBS dragon: one studio op, relayed by the daemon to the OBS source(s) only; resolves with how many took it. */
export async function postStudioOp(op: StudioOp): Promise<number> {
  const res = await fetch(daemonHttpUrl('/api/avatar/studio'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(op),
  });
  if (res.status === 409) throw new NotLiveError();
  if (!res.ok) throw new Error(`studio op ${res.status}`);
  return ((await res.json()) as { renderers: number }).renderers;
}

/** The OBS dragon as the daemon keeps it for a watching studio (`GET /api/avatar/studio-state`); every field is read by
 *  the preview bridge's own rules before it is shown (pages/companions/studioControl.ts `obsView`). */
export interface StudioStateView {
  live: boolean;
  watching: boolean;
  state: unknown;
  reaction: unknown;
  loads: Record<string, unknown>;
}

export async function getStudioState(signal?: AbortSignal): Promise<StudioStateView> {
  const res = await fetch(daemonHttpUrl('/api/avatar/studio-state'), { signal });
  if (!res.ok) throw new Error(`studio state ${res.status}`);
  return (await res.json()) as StudioStateView;
}

/** Force-close a specific renderer (kick a stale/duplicate OBS source). */
export async function closeAvatarRenderer(id: string): Promise<void> {
  const res = await fetch(daemonHttpUrl(`/api/avatar/renderers/${encodeURIComponent(id)}/close`), {
    method: 'POST',
  });
  if (!res.ok) throw new Error(`close renderer ${res.status}`);
}

/** Read whether idle "random thoughts" are currently enabled. */
export async function getIdleThoughts(signal?: AbortSignal): Promise<boolean> {
  const res = await fetch(daemonHttpUrl('/api/avatar/idle-thoughts'), { signal });
  if (!res.ok) throw new Error(`idle-thoughts ${res.status}`);
  return ((await res.json()) as { enabled: boolean }).enabled;
}

/** Toggle idle "random thoughts" (one-sentence thought bubble ~per minute while idle). */
export async function setIdleThoughts(on: boolean): Promise<void> {
  const res = await fetch(daemonHttpUrl('/api/avatar/idle-thoughts'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ on }),
  });
  if (!res.ok) throw new Error(`idle-thoughts ${res.status}`);
}
