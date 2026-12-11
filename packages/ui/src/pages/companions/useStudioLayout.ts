import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  DEFAULT_TABS_PX,
  browserStore,
  clampTabsWidth,
  dragTabsWidth,
  loadTabsWidth,
  saveTabsWidth,
  stacked,
} from '../../lib/studioLayout.ts';

/** A keyboard step for the split handle (arrow keys). */
const KEY_STEP_PX = 16;

/** The studio's layout state: the page's width (stacking), the tabs' width (a drag split, remembered), expanded. */
export function useStudioLayout() {
  const root = useRef<HTMLDivElement | null>(null);
  const [rootWidth, setRootWidth] = useState(0);
  const [windowWidth, setWindowWidth] = useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth));
  const [tabsWidth, setTabsWidth] = useState(() => loadTabsWidth(browserStore()));
  const [expanded, setExpanded] = useState(false);
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const latest = useRef(tabsWidth);
  latest.current = tabsWidth;

  useEffect(() => {
    const el = root.current;
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    if (!el || typeof ResizeObserver === 'undefined') return () => window.removeEventListener('resize', onResize);
    const ro = new ResizeObserver(([entry]) => { if (entry) setRootWidth(entry.contentRect.width); });
    ro.observe(el);
    return () => { ro.disconnect(); window.removeEventListener('resize', onResize); };
  }, []);

  const set = (width: number, save: boolean) => {
    const next = clampTabsWidth(width, rootWidth);
    setTabsWidth(next);
    if (save) saveTabsWidth(browserStore(), next);
  };

  const handle = {
    role: 'separator' as const,
    'aria-orientation': 'vertical' as const,
    'aria-label': 'Resize the preview and the tabs',
    'aria-valuenow': Math.round(clampTabsWidth(tabsWidth, rootWidth)),
    tabIndex: 0,
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { startX: e.clientX, startWidth: clampTabsWidth(latest.current, rootWidth) };
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      if (drag.current) set(dragTabsWidth(drag.current.startWidth, drag.current.startX, e.clientX), false);
    },
    onPointerUp: () => {
      if (!drag.current) return;
      drag.current = null;
      saveTabsWidth(browserStore(), latest.current);
    },
    onDoubleClick: () => set(DEFAULT_TABS_PX, true),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') set(latest.current + KEY_STEP_PX, true);
      else if (e.key === 'ArrowRight') set(latest.current - KEY_STEP_PX, true);
    },
  };

  return {
    root,
    stack: stacked(windowWidth),
    tabsWidth: clampTabsWidth(tabsWidth, rootWidth),
    expanded,
    setExpanded,
    handle,
  };
}
