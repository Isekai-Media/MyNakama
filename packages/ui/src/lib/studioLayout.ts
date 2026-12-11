/**
 * The Companion Studio's layout (2026-10-16: "I want to expand the OBS preview if I want, or window it"):
 * a drag split between the preview and the tabs, remembered per viewer; the tabs stack under the preview on a
 * narrow window; a pop-out window at the stage's aspect. The preview itself keeps the stage's aspect at every size
 * (lib/companionStudio.ts `fitScale`), letterboxed, never stretched.
 */
import type { Pixels } from './streamerSetup.ts';

export const DEFAULT_TABS_PX = 360;
export const MIN_TABS_PX = 300;
/** The tabs never take more than this share of the page's width. */
const MAX_TABS_SHARE = 0.6;
/** Below this page width the tabs drop under the preview. */
export const STACK_BELOW_PX = 1100;
/** The pop-out window opens fitted inside this box, at the stage's aspect. */
const POP_OUT_BOX: Pixels = { width: 960, height: 720 };

/** A per-viewer convenience (browser storage): the width the tabs were dragged to. */
export const TABS_WIDTH_KEY = 'nakama.companionStudio.tabsWidth';

interface WidthStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The handle sits on the tabs' left edge: dragging it left widens the tabs. */
export function dragTabsWidth(startWidth: number, startX: number, x: number): number {
  return startWidth - (x - startX);
}

export function clampTabsWidth(width: number, pageWidth: number): number {
  const max = pageWidth > 0 ? Math.max(MIN_TABS_PX, Math.floor(pageWidth * MAX_TABS_SHARE)) : Number.POSITIVE_INFINITY;
  return Math.min(max, Math.max(MIN_TABS_PX, width));
}

export function loadTabsWidth(store: WidthStore | null): number {
  try {
    const n = Number(store?.getItem(TABS_WIDTH_KEY));
    return Number.isFinite(n) && n >= MIN_TABS_PX ? n : DEFAULT_TABS_PX;
  } catch {
    return DEFAULT_TABS_PX;
  }
}

export function saveTabsWidth(store: WidthStore | null, width: number): void {
  try {
    store?.setItem(TABS_WIDTH_KEY, String(Math.round(width)));
  } catch {
    /* a blocked store only forgets the width */
  }
}

export function stacked(pageWidth: number): boolean {
  return pageWidth > 0 && pageWidth < STACK_BELOW_PX;
}

/** The pop-out window's inner size: the stage's aspect, as large as fits the box. */
export function popOutSize(stage: Pixels): Pixels {
  const scale = Math.min(POP_OUT_BOX.width / stage.width, POP_OUT_BOX.height / stage.height);
  return { width: Math.round(stage.width * scale), height: Math.round(stage.height * scale) };
}

/** The browser's storage, or null where it is blocked. */
export function browserStore(): WidthStore | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
