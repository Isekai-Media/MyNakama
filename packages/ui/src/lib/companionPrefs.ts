import { FRAME_CAP_UNCAPPED, IDLE_RATE_OFF, isFrameCap, isIdleRate, resolveFrameCap, type CompanionFrameCap, type CompanionIdleRate, type CompanionPreferences, type QuietHours } from '@nakama/contracts/settings';

export type { CompanionFrameCap, CompanionPreferences, QuietHours };
export type { CompanionPreferencesPatch } from '@nakama/contracts/settings';
export { COMPANION_SIZE, DEFAULT_COMPANION_PREFS, FRAME_CAP_UNCAPPED } from '@nakama/contracts/settings';

/** The overlay link's frame-cap param (`?fps=30|60|120|uncapped`). */
const FPS_PARAM = 'fps';

/** The link's word for no cap (`fps=uncapped`); the number itself (`fps=0`) reads the same. */
const FPS_UNCAPPED_WORD = 'uncapped';
/** What a renderer takes for no cap. */
const RENDERER_NO_CAP = Infinity;

/** Frame rate (Settings › Streamer and the Studio's scene), in the words the control shows. */
export const FRAME_CAP_CHOICES: ReadonlyArray<{ id: CompanionFrameCap; label: string; sentence: string }> = [
  { id: 30, label: '30 fps', sentence: 'Lightest on your graphics card; motion is a little less smooth.' },
  { id: 60, label: '60 fps', sentence: 'What a 60 fps stream sends: every frame drawn is a frame your viewers see.' },
  { id: 120, label: '120 fps', sentence: 'Smoother on a fast screen; a 60 fps stream sends only half of these frames.' },
  { id: FRAME_CAP_UNCAPPED, label: 'Uncapped', sentence: 'As many frames as your graphics card can draw; the heaviest choice.' },
];

/** An unset cap shows the default (60), resolved by the very rule the daemon sends to every renderer. */
export function shownFrameCap(setting: CompanionFrameCap | null): { id: CompanionFrameCap; isDefault: boolean } {
  return { id: resolveFrameCap(setting), isDefault: setting === null };
}

/** `fps=30`, `60`, `120` or `uncapped` on a page link; anything else is no choice. */
export function frameCapParam(params: URLSearchParams): CompanionFrameCap | null {
  const raw = params.get(FPS_PARAM);
  if (raw === FPS_UNCAPPED_WORD) return FRAME_CAP_UNCAPPED;
  const value = raw && /^\d+$/.test(raw) ? Number(raw) : null;
  return isFrameCap(value) ? value : null;
}

/** What a renderer draws at most (in this order): the page link, then the prefs the daemon sent, then 60; uncapped
 *  becomes the renderer's no cap. */
export function pickFrameCap(fromLink: CompanionFrameCap | null, fromPrefs: number | undefined): number {
  const cap = fromLink ?? resolveFrameCap(isFrameCap(fromPrefs) ? fromPrefs : null);
  return cap === FRAME_CAP_UNCAPPED ? RENDERER_NO_CAP : cap;
}

/** A page link's idle-rate param (`?idlefps=10|12|15|20|30|off`). */
const IDLE_FPS_PARAM = 'idlefps';
const IDLE_OFF_WORD = 'off';

/** `idlefps=` on a page link: a listed rate, or `off`; anything else is no choice. */
export function idleRateParam(params: URLSearchParams): CompanionIdleRate | null {
  const raw = params.get(IDLE_FPS_PARAM);
  if (raw === IDLE_OFF_WORD) return IDLE_RATE_OFF;
  const value = raw && /^\d+$/.test(raw) ? Number(raw) : null;
  return isIdleRate(value) ? value : null;
}

/** The idle rate a renderer takes (in this order): the page link, then the prefs the daemon sent, then none. Off is
 *  null for the renderer: the companion is drawn only as often as its motion needs. */
export function pickIdleRate(fromLink: CompanionIdleRate | null, fromPrefs: number | undefined): number | null {
  const rate = fromLink ?? (isIdleRate(fromPrefs) ? fromPrefs : IDLE_RATE_OFF);
  return rate === IDLE_RATE_OFF ? null : rate;
}

/** Show FPS counter (Settings › Desktop and Settings › Streamer), in the words its switch shows. */
export const SHOW_FPS_COPY = {
  label: 'Show FPS counter',
  sentence: 'A small counter beside your companion, on your desktop and in OBS: its frame rate, and the lowest in the last few seconds.',
} as const;

/** The counter shows only when the daemon's prefs say true; absent (an old daemon) or anything else is off. */
export function fpsCounterOn(cmd: { showFps?: unknown }): boolean {
  return cmd.showFps === true;
}

/** "Quiet from 22:00 to 08:00, overnight", or "Off". */
export function quietSummary(quiet: QuietHours): string {
  if (!quiet.enabled) return 'Off';
  if (quiet.start === quiet.end) return 'Start and end are the same, so it is never quiet';
  const overnight = quiet.end < quiet.start ? ', overnight' : '';
  return `Quiet from ${quiet.start} to ${quiet.end}${overnight}`;
}

export function sizePercent(size: number): string {
  return `${Math.round(size * 100)}%`;
}
