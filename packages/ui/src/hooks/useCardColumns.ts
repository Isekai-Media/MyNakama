import { useEffect, useState } from 'react';
import { CARD_COLUMNS_FROM, PAIRED_COLUMNS_FROM, columnsForWidth, pairedColumnsForWidth, type ColumnCount } from '@nakama/kit';

const widthNow = (): number => (typeof window === 'undefined' ? 0 : window.innerWidth);

/**
 * Which column scale a screen uses. `default`: the kit's `columnsForWidth` (two from xl, three from 2xl; Companions,
 * Memory, Settings). `paired`: two from lg and never three (Overview and Streamer, 2026-11-24).
 */
type ColumnScale = 'default' | 'paired';

const SCALES: Record<ColumnScale, { of: (width: number) => ColumnCount; breakpoints: readonly number[] }> = {
  default: { of: columnsForWidth, breakpoints: [CARD_COLUMNS_FROM[2], CARD_COLUMNS_FROM[3]] },
  paired: { of: pairedColumnsForWidth, breakpoints: [PAIRED_COLUMNS_FROM] },
};

/** The columns a window this wide takes on this scale (pure, for tests and the hook). */
export function columnsOn(scale: ColumnScale, width: number): ColumnCount {
  return SCALES[scale].of(width);
}

/**
 * How many columns of cards the window takes now, for the kit's `CardColumns`. It follows the window: read once, then
 * again whenever the width crosses one of the scale's breakpoints. One column where there is no window (a server
 * render, a test).
 */
export function useCardColumns(scale: ColumnScale = 'default'): ColumnCount {
  const [columns, setColumns] = useState<ColumnCount>(() => columnsOn(scale, widthNow()));
  useEffect(() => {
    const read = () => setColumns(columnsOn(scale, widthNow()));
    const queries = SCALES[scale].breakpoints.map((px) => window.matchMedia(`(min-width: ${px}px)`));
    for (const q of queries) q.addEventListener('change', read);
    read();
    return () => { for (const q of queries) q.removeEventListener('change', read); };
  }, [scale]);
  return columns;
}
