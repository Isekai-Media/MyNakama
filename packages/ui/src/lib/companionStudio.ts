/**
 * The Companion Studio's rules and words. The screens (pages/companions/) only lay them out.
 *
 * The OBS preview law (2026-10-16): the preview is exactly what the overlay shows, at the stage's own pixels.
 * It loads the very overlay link at that size and is scaled to fit, so it has no bounds of its own: the stage's
 * edges are the preview's edges.
 */
import type { SpeciesDetail } from '../api/species.ts';
import type { Pixels } from './streamerSetup.ts';
import { shownSurfaces, type KnownSnapshot, type ModuleNeed } from '@nakama/contracts/modules';
import { ENERGY_CHOICES, type CompanionEnergy, type CompanionRange } from './companionMotion.ts';
import type { EnergyMoves } from './energyMoves.ts';

type Movement = SpeciesDetail['movements'][number];

/** The scale that fits the whole stage inside the box (0 until both are measured). */
export function fitScale(box: Pixels, stage: Pixels): number {
  if (box.width <= 0 || box.height <= 0 || stage.width <= 0 || stage.height <= 0) return 0;
  return Math.min(box.width / stage.width, box.height / stage.height);
}

const PREVIEW_PARAM = 'preview';

/** The overlay link, marked as the studio's preview (muted, and listening to the studio). */
export function previewLink(overlayUrl: string): string {
  const url = new URL(overlayUrl);
  url.searchParams.set(PREVIEW_PARAM, '1');
  return url.toString();
}

export function isPreview(params: URLSearchParams): boolean {
  return params.get(PREVIEW_PARAM) === '1';
}

export interface LightingChoice {
  id: 'clock' | 'dawn' | 'noon' | 'dusk' | 'night';
  label: string;
  /** The hour shown (local, 0–24); null follows the clock. */
  hour: number | null;
}

export const LIGHTING: readonly LightingChoice[] = [
  { id: 'clock', label: 'Follow the clock', hour: null },
  { id: 'dawn', label: 'Dawn', hour: 6.5 },
  { id: 'noon', label: 'Noon', hour: 12 },
  { id: 'dusk', label: 'Dusk', hour: 18.5 },
  { id: 'night', label: 'Night', hour: 22 },
];

const CHANGE = '_to_';

const ROW_SEPARATOR = ' · ';
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A clip's name in words; `baseRow` (a kept clip's base-set row, `lib/baseRows.ts`) reads beside it: "Spin · Tail chase". */
export function movementLabel(name: string, baseRow?: string): string {
  const words = (s: string) => s.split('_').filter(Boolean).join(' ');
  const text = capital(name.includes(CHANGE) ? name.split(CHANGE).map(words).join(' → ') : words(name));
  return baseRow ? `${text}${ROW_SEPARATOR}${capital(words(baseRow))}` : text;
}

const GROUPS: ReadonlyArray<{ kind: Movement['kind']; title: string; sentence: string }> = [
  { kind: 'stay', title: 'Stays', sentence: 'Loops it rests in.' },
  { kind: 'move', title: 'Moves', sentence: 'One-off gestures.' },
  { kind: 'change', title: 'Changes posture', sentence: 'From one way of being to another.' },
];

/** The movements by group, groups with none left out. `keep` (the Movement tab's filter): only these; null keeps every one. */
export function movementGroups(movements: readonly Movement[], keep: ReadonlySet<string> | null = null): Array<{ kind: Movement['kind']; title: string; sentence: string; items: Movement[] }> {
  return GROUPS.map((g) => ({ ...g, items: movements.filter((m) => m.kind === g.kind && (!keep || keep.has(m.name))) })).filter((g) => g.items.length > 0);
}

/** The Movement tab's energy stop: All, or one energy. */
export type MoveLevel = 'all' | CompanionEnergy;

/** What the moves list shows for a stop: `keep` the moves kept (null: every one), and the line above them. */
export interface MoveFilterView { keep: ReadonlySet<string> | null; line: string }

/**
 * The moves list for an energy stop and range, on the Movement tab. All keeps every move. A level keeps what that
 * energy draws on (`lib/energyMoves.ts`); while the companion's file is read, or when it cannot be, every move shows and
 * the line says so. On a companion with no labels the range does not change an energy's moves (the engine does not
 * narrow them by range), and the line says that plainly rather than hide anything.
 */
export function moveFilterView(level: MoveLevel, range: CompanionRange, moves: EnergyMoves | null | undefined): MoveFilterView {
  if (level === 'all') return { keep: null, line: STUDIO_COPY.movesAll };
  if (moves === undefined) return { keep: null, line: STUDIO_COPY.movesReading };
  if (moves === null) return { keep: null, line: STUDIO_COPY.movesUnread };
  const label = ENERGY_CHOICES.find((c) => c.id === level)!.label;
  const note = range !== 'everywhere' && moves.by !== 'labels' ? ` ${STUDIO_COPY.rangeNotMoves}` : '';
  return { keep: moves.names, line: `The moves ${label} draws on; the rest are hidden.${note}` };
}

const KB = 1024;
const MB = KB * KB;

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return 'unknown';
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / KB))} KB`;
}

/** The Studio's tabs. There is no Voice tab: the voice is the persona's, set in the persona editor. */
export type StudioTabId = 'movements' | 'spellbook' | 'model' | 'effects' | 'obs';

const TABS: ReadonlyArray<{ id: StudioTabId; label: string } & ModuleNeed> = [
  { id: 'movements', label: 'Movements' },
  { id: 'spellbook', label: 'Spellbook' },
  { id: 'model', label: 'Model' },
  { id: 'effects', label: 'Effects' },
  { id: 'obs', label: 'OBS', needs: 'obs-overlay' },
];

/** The studio's tabs for this install, from the daemon's answer (the OBS tab needs the OBS overlay). */
export function studioTabs(snapshot: KnownSnapshot): Array<{ id: StudioTabId; label: string }> {
  return shownSurfaces(TABS, snapshot).map(({ id, label }) => ({ id, label }));
}

/** The tab an id opens: itself when it is a Studio tab, else Movements (a saved `voice` from the old Voice tab, or any
 *  retired id), so the Studio never draws a panel for a tab that does not exist. A real tab this profile hides (OBS on a
 *  desk) is CompanionStudio's own fallback, as before. */
export function shownStudioTab(id: string): StudioTabId {
  return TABS.find((t) => t.id === id)?.id ?? 'movements';
}

/** Every word the studio says, in one place. */
export const STUDIO_COPY = {
  title: 'Companion Studio',
  pickerTitle: 'Your companions',
  noCompanions: 'No companion is installed yet.',
  /** Under the companions: swaps the companion in use for the one previewed. The dropdown alone only previews. */
  load: 'Load',
  noPreviewDesktop: 'Your companion lives on your desktop. The stage preview is for streaming.',
  previewWaiting: 'Waiting for the overlay…',
  noMovement: 'No movement',
  playSoon: 'Playing a movement here comes with the next engine update.',
  lightingSoon: 'Time-of-day previews come with the next engine update.',
  noMovements: 'This companion has no movements in its package yet.',
  noEffects: 'This companion does not ship any effects yet.',
  noPackageVoices: 'None of its own: it speaks in the voice saved on the persona.',
  voiceLink: 'Change the voice in the persona’s settings',
  alertsReachStream: 'These reach your stream too.',
  testControls: 'Test stream events',
  streamEvents: 'Stream events',
  movesAll: 'Every move it has.',
  movesReading: 'Reading which moves this energy uses…',
  movesUnread: 'Its file could not be read, so every move shows.',
  noMovesForEnergy: 'No moves for this energy.',
  rangeNotMoves: 'The range sets where it may fly, not which moves it uses.',
  restsIn: 'Marked: where it rests',
  /** The Studio's Any stop (B3): the energy `any`, the body picks its own level; the Movements tab shows every move. */
  anyLabel: 'Any',
  anyStop: 'It picks its own energy and changes it by itself; every move it has shows.',
  anyLine: 'It picks its own energy as it goes, and every move shows',
  /** Under the energy row when the companion was asked into another energy than the saved one (energy display syncs). */
  energyLive: (live: string, saved: string) => `Live now: ${live}, for this stream only. Your setting, ${saved}, is where it starts next time.`,
  rangeGroundOnly: 'It cannot fly, so its range is Ground only.',
  rangeLive: (live: string, saved: string) => `Range now: ${live}. Your setting, ${saved}, is where it starts next time.`,
  /** The distance row beside the range (the distance axis, 2026-11-20): live only, never saved. */
  distanceLabel: 'Distance',
  distanceDefault: 'Where it normally stands.',
  distanceCloseUp: 'Walks right up to the camera, near and big, to listen in.',
  distanceFar: 'Steps back, small and far away.',
  distanceMoving: 'On its way between distances.',
  distanceNoBody: 'No companion is on stage right now, so there is no distance to show or choose.',
  distanceSentence: 'Where it stands from the camera now. Pick one to move it; a fresh start begins at Default.',
  testControlsSentence: 'Fire a real alert to test a reaction; under a button, the variant your companion played here.',
  speakTestLines: 'Speak test lines',
  speakTestLinesSentence: 'Off: your companion performs a test alert without saying its line, here and on your stream.',
  maneuvers: 'Moves',
  maneuversSentence: 'Ask for the roll or the flip; the engine line under the canvas says whether it played or why not.',
  movementTitle: 'Movement settings',
  movementSentence: 'How your companion behaves: sleepy or restless, and how it answers your stream.',
  idleTitle: "Idle's rhythm",
  idleSentence: 'When Energy is Idle: one quick lap of the stage, then a rest. Empty is the companion’s own timing.',
  reactionsTitle: 'Event reactions',
  reactionsSentence: 'Whether the companion performs for each stream event, and how long before it does again. Empty is the companion’s own cooldown. These are the companion’s, shared by every persona, and save as you change them.',
  environment: 'Environment',
  facecamSentence: 'Your face cam on your stream: drag the frame over the preview to line it up. Your companion never goes inside it and can sit on top.',
  facecamReset: "Back to this world's own face-cam box.",
  shadowSentence: 'The shadow under your companion on this world, here and on your stream. Saved for this world only.',
  modelSection: 'The model',
  packageVoicesRow: 'Voices',
  idleThoughts: 'Idle thoughts',
  idleThoughtsSentence: 'A one-line thought now and then while it is idle.',
  fourthWall: 'Break the fourth wall',
  quickToggles: 'Quick switches',
} as const;
