/**
 * Adapter: the daemon's Spellbook for the selected companion (`GET /api/spellbook`, `@nakama/contracts/spellbook`) as the
 * Studio's Spellbook tab: the index (one kit ListRow per chapter), each chapter's pages in order (one kit BookPage
 * each, its command lines from `agentLines`), or the one plain state that stands for the book. Pure: no React, no call.
 */
import type { IconName } from '@nakama/kit';
import { agentLines, type SpellbookChapterId } from '@nakama/contracts/spellbook';
import type { SpellbookRead } from '../api/spellbook.ts';

/** Every word the tab says of its own. */
export const SPELLBOOK_COPY = {
  index: 'Index',
  locked: 'locked',
  noCompanion: { title: 'No companion selected', body: 'Install or choose a companion, and its Spellbook opens here.' },
  reading: { title: 'Reading the Spellbook…', body: 'Nakama is reading what your companion can do.' },
  unavailable: { title: 'The Spellbook is unavailable', body: 'Nakama is not answering. Its Spellbook shows once it is running again.' },
  noBook: { title: 'No Spellbook yet', body: 'Nakama has no Spellbook for this companion.' },
} as const;

/** The chapter's icon, by its id (the contract's own icon names are the Grimoire's ink drawings, not the kit's set). */
const CHAPTER_ICON: Record<SpellbookChapterId, IconName> = {
  movement: 'paw',
  dances: 'sparkle',
  routines: 'clock',
  talking: 'chat',
  app: 'settings',
};

type SpellbookStatus = 'no-companion' | 'reading' | 'unavailable' | 'no-book';
interface SpellbookIndexRow { id: SpellbookChapterId; title: string; icon: IconName; detail: string; pages: string }
/** `locked` is the reason while the page's connector is down (its first text line says it too); it offers no line then. */
interface SpellbookPageView { title: string; text: readonly string[]; commands: string[]; locked?: string }
interface SpellbookChapterView { id: SpellbookChapterId; title: string; overview: string; pages: SpellbookPageView[] }
export type SpellbookView =
  | { kind: 'state'; status: SpellbookStatus; title: string; body: string }
  | { kind: 'book'; title: string; subtitle?: string; index: SpellbookIndexRow[]; chapters: SpellbookChapterView[] };

const state = (status: SpellbookStatus, copy: { title: string; body: string }): SpellbookView => ({ kind: 'state', status, ...copy });
const pageCount = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

/**
 * The tab's view. `companion` is the Studio's companion id: null when there is none, undefined while it is read.
 * `read` is the book's read, undefined while it is under way. A book for another companion (the read in hand from
 * before a switch) is still reading, never shown under the new companion.
 */
export function spellbookView(companion: string | null | undefined, read: SpellbookRead | undefined): SpellbookView {
  if (companion === null) return state('no-companion', SPELLBOOK_COPY.noCompanion);
  if (companion === undefined || !read) return state('reading', SPELLBOOK_COPY.reading);
  if (read.state === 'unavailable') return state('unavailable', SPELLBOOK_COPY.unavailable);
  if (read.state === 'none') return state('no-book', SPELLBOOK_COPY.noBook);
  const { book } = read;
  if (book.companion.id !== companion) return state('reading', SPELLBOOK_COPY.reading);
  if (book.chapters.length === 0) return state('no-book', SPELLBOOK_COPY.noBook);
  return {
    kind: 'book',
    title: book.title,
    subtitle: book.subtitle,
    index: book.chapters.map((c) => ({ id: c.id, title: c.title, icon: CHAPTER_ICON[c.id] ?? 'layers', detail: c.overview, pages: pageCount(c.pages.length) })),
    chapters: book.chapters.map((c) => ({
      id: c.id,
      title: c.title,
      overview: c.overview,
      pages: c.pages.map((p) => ({ title: p.title, text: p.text, commands: agentLines(p), ...(p.locked ? { locked: p.locked.why } : {}) })),
    })),
  };
}
