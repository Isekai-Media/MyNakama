/** The Memories page's grouping, in plain code: the domains with their counts, and the one bar's
 *  date filter and search. */
import type { MemoryNoteMeta } from '../../api/memory.ts';
import { MEMORY_CATEGORIES, type MemoryCategory } from '@nakama/contracts/memory';

export { MEMORY_CATEGORIES };
export type { MemoryCategory };

export const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  people: 'People',
  games: 'Games',
  topics: 'Topics',
  health: 'Health',
  work: 'Work',
  log: 'Days',
};

export const DATE_FILTERS = [
  { id: 'any', label: 'Any time' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: 'year', label: 'This year' },
] as const;
export type DateFilter = (typeof DATE_FILTERS)[number]['id'];

interface MemoryGroup {
  category: MemoryCategory;
  label: string;
  count: number;
  notes: MemoryNoteMeta[];
}

const when = (n: Pick<MemoryNoteMeta, 'updated' | 'created'>) => Date.parse(n.updated ?? n.created ?? '') || 0;

/** Every domain in a fixed order with its count; newest first inside. */
export function groupByCategory(notes: readonly MemoryNoteMeta[]): MemoryGroup[] {
  return MEMORY_CATEGORIES.map((category) => {
    const inside = notes.filter((n) => n.category === category).sort((a, b) => when(b) - when(a) || a.title.localeCompare(b.title));
    return { category, label: CATEGORY_LABELS[category], count: inside.length, notes: inside };
  });
}

/** The start of this week (Monday), month or year, local time. */
function windowStart(filter: Exclude<DateFilter, 'any'>, now: Date): number {
  if (filter === 'year') return new Date(now.getFullYear(), 0, 1).getTime();
  if (filter === 'month') return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday.getTime();
}

/** The notes the bar lets through: the search hits (when searching) inside the date window. A note
 *  with no date shows only for "Any time". */
export function visibleNotes<N extends Pick<MemoryNoteMeta, 'path' | 'updated' | 'created'>>(
  notes: readonly N[],
  bar: { date: DateFilter; hits: readonly string[] | null },
  now = new Date(),
): N[] {
  const hits = bar.hits ? new Set(bar.hits) : null;
  return notes.filter((n) => {
    if (hits && !hits.has(n.path)) return false;
    if (bar.date === 'any') return true;
    const t = when(n);
    return t > 0 && t >= windowStart(bar.date, now);
  });
}
