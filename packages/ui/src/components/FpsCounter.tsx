import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { StatusPill } from '@nakama/kit';
import type { CompanionPrefsCommand } from '../avatar/channelMessage.ts';
import type { FrameRate } from '../avatar/renderer/renderReadout.ts';
import { fpsCounterOn } from '../lib/companionPrefs.ts';
import { runFpsCounter, type FpsCounterView, type Point } from './FpsCounter.ts';

/** The page's own box at a point (its inline position lives on the overlay page, the way QuickMenuPlace does). */
export type FpsCounterPlace = ComponentType<{ x: number; y: number; children: ReactNode }>;

interface Props {
  /** Companion prefs, the road the frame cap and the bubbles setting already ride (useAvatarStage's onCompanionPrefs). */
  prefs: (cb: (cmd: CompanionPrefsCommand) => void) => () => void;
  /** The renderer's frame rate (useAvatarStage's frameRate). */
  read: () => FrameRate | null;
  /** The head, page pixels (useAvatarStage's talkAnchor), or null. */
  anchor: () => Point | null;
  place: FpsCounterPlace;
}

const everyMs = (ms: number, fn: () => void) => {
  const id = setInterval(fn, ms);
  return () => clearInterval(id);
};

/**
 * The FPS counter beside the companion (the desktop presenter and the OBS overlay), while Show FPS counter is on.
 * Off: nothing on screen, no read, no timer. It takes no clicks and is never one of the presenter's hit rects.
 */
export function FpsCounter({ prefs, read, anchor, place: Place }: Props) {
  const [on, setOn] = useState(false);
  const [view, setView] = useState<FpsCounterView | null>(null);
  // The latest reader and anchor, so a page that passes new functions each render keeps ONE interval.
  const [latest] = useState(() => ({ read, anchor }));
  latest.read = read;
  latest.anchor = anchor;

  useEffect(() => prefs((cmd) => setOn(fpsCounterOn(cmd))), [prefs]);

  useEffect(() => {
    if (!on) {
      setView(null);
      return;
    }
    return runFpsCounter({
      read: () => latest.read(),
      anchor: () => latest.anchor(),
      stage: () => ({ w: window.innerWidth, h: window.innerHeight }),
      every: everyMs,
      show: setView,
    });
  }, [on]);

  if (!on || !view) return null;
  return (
    <Place x={view.x} y={view.y}>
      <span data-fps-counter="" className="pointer-events-none select-none">
        <StatusPill tone="idle" dot={false} label={view.label} />
      </span>
    </Place>
  );
}
