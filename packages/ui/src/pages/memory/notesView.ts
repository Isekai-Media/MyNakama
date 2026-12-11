/**
 * The Notes tab's view model (round 2): pure, so the tab stays a thin render of it. The top level is the PILLARS, from
 * the index (which reads `Pillars.md`, the truth): Mind, Body, Soul and any the user added. The old flat categories
 * are not shown. A pillar's own page sits under its pillar. Day notes (one per local date) are their own list, the
 * day view, newest first, and are left out of the pillar they live in so nothing shows twice.
 */
import { DAYS_THREAD, DAY_NOTE_KIND } from '@nakama/contracts/secondBrain';
import type { IndexedNote, NotesTreeView } from '../../api/secondBrain.ts';

interface ThreadView { slug: string; title: string; notes: IndexedNote[] }
export interface PillarView {
  id: string;
  title: string;
  /** Notes filed in it, its own page and day notes aside. */
  count: number;
  /** The pillar's own page (`mind/mind.md`). */
  page: IndexedNote | null;
  threads: ThreadView[];
  /** Notes straight inside the pillar's folder. */
  loose: IndexedNote[];
  /** Notes filed in another pillar that also feed this one (`pillars:` weights). */
  alsoFeeds: IndexedNote[];
}

const isDayNote = (n: Pick<IndexedNote, 'kind' | 'thread'>): boolean => n.kind === DAY_NOTE_KIND || n.thread === DAYS_THREAD;
const when = (n: IndexedNote): string => n.updated ?? n.created ?? '';
const newest = (a: IndexedNote, b: IndexedNote): number => when(b).localeCompare(when(a)) || a.title.localeCompare(b.title);

/** Every pillar in the index's order, its notes placed: its page, its threads, the loose ones, the ones it shares. */
export function pillarViews(tree: NotesTreeView, notesOf: Readonly<Record<string, readonly IndexedNote[]>>): PillarView[] {
  return tree.pillars.map((p) => {
    const page = `${p.id}/${p.id}.md`;
    const notes = (notesOf[p.id] ?? []).filter((n) => n.root === 'notes' && !isDayNote(n));
    const own = notes.filter((n) => n.path.split('/')[0] === p.id);
    const threads: ThreadView[] = p.threads.filter((t) => !t.slug.includes('/') && t.slug !== DAYS_THREAD).map((t) => ({
      slug: t.slug,
      title: t.title,
      notes: own.filter((n) => n.path !== `${p.id}/${t.slug}/${t.slug}.md` && (n.thread === t.slug || n.thread?.startsWith(`${t.slug}/`))).sort(newest),
    }));
    const loose = own.filter((n) => n.path !== page && !n.thread).sort(newest);
    return {
      id: p.id, title: p.title,
      count: own.filter((n) => n.path !== page).length,
      page: own.find((n) => n.path === page) ?? null,
      threads, loose,
      alsoFeeds: notes.filter((n) => n.path.split('/')[0] !== p.id).sort(newest),
    };
  });
}

/** The day view: one row per day note, newest date first, from whichever pillar holds them. */
export function dayNotes(notesOf: Readonly<Record<string, readonly IndexedNote[]>>): IndexedNote[] {
  const seen = new Map<string, IndexedNote>();
  for (const list of Object.values(notesOf)) for (const n of list) if (n.root === 'notes' && isDayNote(n)) seen.set(n.path, n);
  return [...seen.values()].sort((a, b) => b.path.localeCompare(a.path));
}

/** A day note's date, from its file name (`soul/days/2026-11-25.md` → `2026-11-25`). */
export const dayOf = (n: Pick<IndexedNote, 'path'>): string => n.path.split('/').pop()!.replace(/\.md$/, '');

/** How many notes a pillar holds, said plainly. */
export const countLine = (n: number): string => `${n} ${n === 1 ? 'note' : 'notes'}`;
