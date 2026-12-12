/**
 * The streamer setup after the hatch (streamer profile only): three skippable steps that put the
 * companion on the stream and connect chat. The rules and every word the steps say live here; the
 * screens (onboarding/streamer/) only lay them out.
 */
import type { Display } from './displays.ts';
import { obsStageWorlds, stageLabel } from './overlayLink.ts';
import type { LibraryWorld } from '../api/avatar.ts';
import { OBS_ENVIRONMENT_WORLD, STUDIO_WORLDS, type CanvasSizePx, type FacecamRectPx, type OverlaySize, type StreamerSetupStep } from '@nakama/contracts/settings';
import type { SbProblem } from '@nakama/contracts/stream';

export type { CanvasSizePx, FacecamRectPx, OverlaySize, StreamerSetupStep, SbProblem };
import { OBS_WORLD_LABEL, worldOffered, type ObsCheck } from '@nakama/contracts/obs';
export type { ObsCheck };
export { MIN_FACECAM_PX, OVERLAY_SIZES, STREAMER_SETUP_STEPS } from '@nakama/contracts/settings';

/** Where to get Streamer.bot (free); the app never installs it. */
export const STREAMER_BOT_SITE = 'https://streamer.bot';
const DEFAULT_SIZE: OverlaySize = '1920x1080';
/** A monitor this tall or taller suggests that stream size (bigger monitors still stream 1440p). */
const SIZE_BY_HEIGHT: ReadonlyArray<[number, OverlaySize]> = [[1440, '2560x1440'], [1080, '1920x1080'], [0, '1280x720']];

export const SETUP_STEP_COPY: Record<StreamerSetupStep, { title: string; sentence: string }> = {
  stage: { title: 'Where will it stand?', sentence: 'Pick the ground your companion stands on in your stream.' },
  obs: { title: 'Put it in OBS', sentence: 'Add your companion to OBS as a Browser Source, then press Test it to see it move.' },
  chat: { title: 'Connect your chat', sentence: 'Connect Streamer.bot so your companion can see your chat.' },
};

/**
 * The setup fills the window for a streamer who SET UP the streamer parts (`streamerFacts(snapshot).setUp`, the one
 * reading in lib/profile.ts) while it is due or opened again. Never `profile === 'streamer'`: under A1 that means
 * streaming now, and a streamer who is not live would never get the setup back. false until the daemon answers.
 */
export function setupShown({ setUp, due, opened }: { setUp: boolean; due: boolean; opened: boolean }): boolean {
  return setUp && (due || opened);
}

/**
 * The ONE list of stages to choose from, for onboarding, Settings › Streamer and the Companion Studio: the installed
 * STUDIO_WORLDS in that order (OBS, then Stone; the other floors were trimmed, 2026-11-16, and the seasons cut, 2026-12-10).
 */
export function stageChoices<W extends { id: string; name: string }>(worlds: readonly W[]): W[] {
  const installed = obsStageWorlds(worlds);
  return STUDIO_WORLDS.map((id) => installed.find((w) => w.id === id)).filter((w): w is W => Boolean(w));
}

/**
 * The Companion Studio's stages: the one list above, less the OBS world while OBS is not connected (2026-12-05:
 * "Only when OBS is connected then the world shows"). The same rule names the Brain's world (`worldOffered`).
 */
export function offeredStages<W extends { id: string }>(stages: readonly W[], obsConnected: boolean): W[] {
  return stages.filter((w) => worldOffered(w.id, obsConnected));
}

/** The OBS environment's name in every stage choice: the one name the Brain is given too (contracts/obs.ts). */
export { OBS_WORLD_LABEL };

/** A stage choice's name: OBS for the OBS environment, the world's own short name otherwise. */
export function stageChoiceLabel(w: Pick<LibraryWorld, 'id' | 'name'>): string {
  return w.id === OBS_ENVIRONMENT_WORLD ? OBS_WORLD_LABEL : stageLabel(w);
}

/** A world's stage shadow is on unless the streamer switched it off there (no world reads on). */
export function shadowOn(shadowOff: readonly string[] | undefined, world: string | null): boolean {
  return !world || !(shadowOff ?? []).includes(world);
}

/** The list with one world's shadow switched (each world once; the list given is never changed). */
export function withShadow(shadowOff: readonly string[] | undefined, world: string, on: boolean): string[] {
  const rest = (shadowOff ?? []).filter((w) => w !== world);
  return on ? rest : [...rest, world];
}

/** The stream size to suggest: the main monitor's class. */
export function suggestedSize(displays: readonly Display[]): OverlaySize {
  const main = displays.find((d) => d.primary) ?? displays[0];
  if (!main) return DEFAULT_SIZE;
  return SIZE_BY_HEIGHT.find(([h]) => main.height >= h)![1];
}

export interface Pixels {
  width: number;
  height: number;
}

const FULL_SCREEN: OverlaySize = 'full';
const FALLBACK_PIXELS: Pixels = { width: 1920, height: 1080 };

/** The stage's pixels: a fixed size as written, Full screen as the main screen (1080p when none is known). */
export function sizeOf(size: OverlaySize, screen: Pixels | null = null): Pixels {
  if (size === FULL_SCREEN) return screen ?? FALLBACK_PIXELS;
  const [width, height] = size.split('x').map(Number) as [number, number];
  return { width, height };
}

/** "3840 × 2160": the same writing as a fixed stage size. */
export function pixelLabel({ width, height }: Pixels): string {
  return `${width} × ${height}`;
}

export function sizeLabel(size: OverlaySize, screen: Pixels | null): string {
  const label = pixelLabel(sizeOf(size, screen));
  return size === FULL_SCREEN ? `Full screen (${label})` : label;
}

/**
 * Desktop mode's stage: the primary screen's own pixels (`mainScreen` already picks the primary, else the
 * first screen). A 4K screen stays 4K. The stream suggestion still caps a tall monitor at 1440p; this does
 * not, and it is never written to the saved stream size. 1080p until the screen is known.
 */
export function desktopStage(screen: Pixels | null): Pixels {
  if (!screen || screen.width <= 0 || screen.height <= 0) return FALLBACK_PIXELS;
  return { width: screen.width, height: screen.height };
}

/** The main screen's pixels, from the shell's display list; null when it cannot list them. */
export function mainScreen(displays: readonly Display[]): Pixels | null {
  const main = displays.find((d) => d.primary) ?? displays[0];
  return main ? { width: main.width, height: main.height } : null;
}

/** The Browser Source steps, in OBS's own words, with the exact values. */
export function obsSteps({ width, height }: Pixels): string[] {
  return [
    'In OBS, under Sources, click + and choose Browser.',
    'Paste the link into URL.',
    `Set Width to ${width} and Height to ${height}.`,
    'Leave "Shutdown source when not visible" unticked, so your companion keeps up while hidden.',
  ];
}

export const TRANSPARENT_NOTE = 'The background is already see-through, so there is nothing else to change.';

/** The latest real chat line the daemon heard after Connect (memory only). */
export interface HeardLine {
  name: string;
  text: string;
  at: number;
}

export interface ChatStatus {
  state: 'connected' | 'disconnected' | 'reconnecting';
  problem: SbProblem | null;
  port: number | null;
  heard?: HeardLine | null;
}

const SETUP_INVITE = 'Say hi in your chat: your companion will show it here.';

/** The proof that chat arrives: a real line, or the invitation to send one (the setup's, unless given). */
export function heardLine(heard: HeardLine | null | undefined, invite: string = SETUP_INVITE): string {
  return heard ? `Got it: ${heard.name} said "${heard.text}".` : invite;
}

/** Chat's status in one plain line. */
export function chatStatusLine({ state, problem, port }: ChatStatus): { ok: boolean; text: string } {
  if (state === 'connected') return { ok: true, text: 'Connected to Streamer.bot.' };
  const onPort = port ? ` on port ${port}` : '';
  const text: Record<SbProblem, string> = {
    unreachable: `Streamer.bot isn't answering: open it and start its WebSocket Server${onPort}.`,
    'password-needed': 'Streamer.bot is asking for a password: type the one set in its WebSocket Server.',
    'password-wrong': "Streamer.bot didn't accept the password: check the one set in its WebSocket Server.",
    'not-streamerbot': `Something other than Streamer.bot is answering${onPort}: check the address.`,
    'bad-address': "That address doesn't look right: Streamer.bot's is usually ws://127.0.0.1:8080/.",
    connecting: 'Looking for Streamer.bot…',
    unknown: 'Not connected yet: Nakama keeps trying in the background.',
  };
  return { ok: false, text: text[problem ?? 'unknown'] };
}

/** What Nakama sees in OBS (read only), in one plain sentence, in OBS's own menu words. */
export function obsCheckLine(check: ObsCheck | null): { ok: boolean; text: string } {
  if (!check) return { ok: false, text: 'Looking for OBS…' };
  switch (check.state) {
    case 'found':
      return { ok: true, text: `Nakama sees your companion in OBS (${check.sources.join(', ')}).` };
    case 'missing':
      return { ok: false, text: 'OBS is open, but no Browser Source shows your companion yet.' };
    case 'password-needed':
      return { ok: false, text: 'OBS is asking for its WebSocket password: copy it from Tools → WebSocket Server Settings → Show Connect Info.' };
    case 'password-wrong':
      return { ok: false, text: "OBS didn't accept that password: check it in Tools → WebSocket Server Settings → Show Connect Info." };
    case 'not-obs':
      return { ok: false, text: 'Something other than OBS answered on that port: check the port in Tools → WebSocket Server Settings.' };
    default:
      return { ok: false, text: "Nakama can't see OBS: in OBS, open Tools → WebSocket Server Settings and tick Enable WebSocket server." };
  }
}
