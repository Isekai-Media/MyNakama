import { Children, type ReactNode } from 'react';

export type ColumnCount = 1 | 2 | 3;

/** The window widths (px) from which cards stand two and three abreast: the scale's `xl` and `2xl` breakpoints. */
export const CARD_COLUMNS_FROM: Readonly<Record<2 | 3, number>> = { 2: 1280, 3: 1536 };

/** How many columns of cards a window this wide takes. */
export function columnsForWidth(width: number): ColumnCount {
  return width >= CARD_COLUMNS_FROM[3] ? 3 : width >= CARD_COLUMNS_FROM[2] ? 2 : 1;
}

/**
 * The window width (px) from which a paired screen (Overview, Streamer) stands its cards two abreast: the scale's `lg`,
 * where the NavRail moves to the side (2026-11-24: "from the second size up … two cards per row"). Never three.
 */
export const PAIRED_COLUMNS_FROM = 1024;

/** A paired screen's columns: two from `lg`, one below it. */
export function pairedColumnsForWidth(width: number): 1 | 2 {
  return width >= PAIRED_COLUMNS_FROM ? 2 : 1;
}

/** Literal classes: Tailwind reads only whole class names. */
const GRID: Record<ColumnCount, string> = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3' };

/**
 * Cards side by side, each column a stack of its own: the cards are dealt across the columns in order (first card to
 * the first column, second to the second, and round again), and a column's cards sit one under another with nothing
 * tying them to the row beside them. So when a card folds, the cards under it in its column move up at once. A grid
 * of rows cannot do that: a row is as tall as its tallest card, and a folded card leaves a hole beside it.
 *
 * The screen says how many columns (`columnsForWidth` of the window, read by a hook of the screen's): the kit holds
 * no state and reads no window.
 *
 * The odd-count rule (2026-11-24: "if it's an odd number of components then the last one would keep the full
 * row"): with two columns and an odd number of cards, the last one spans the full width under the columns, never a
 * lone half-width card. The columns above it keep their own folding stacks.
 */
export function CardColumns({ columns = 1, children }: { columns?: ColumnCount; children: ReactNode }) {
  const all = Children.toArray(children);
  const spanLast = columns === 2 && all.length % 2 === 1;
  const cards = spanLast ? all.slice(0, -1) : all;
  const stacks = Array.from({ length: columns }, (_, c) => cards.filter((_, i) => i % columns === c));
  const grid = cards.length > 0 && (
    <div data-kit="card-columns" data-columns={columns} className={`grid ${GRID[columns]} gap-gutter items-start min-w-0`}>
      {stacks.map((stack, c) => (
        <div key={c} data-kit="card-column" className="flex flex-col gap-gutter min-w-0">{stack}</div>
      ))}
    </div>
  );
  if (!spanLast) return grid || null;
  return (
    <div data-kit="card-columns-odd" className="flex flex-col gap-gutter min-w-0">
      {grid}
      <div data-kit="card-span" className="min-w-0">{all[all.length - 1]}</div>
    </div>
  );
}
