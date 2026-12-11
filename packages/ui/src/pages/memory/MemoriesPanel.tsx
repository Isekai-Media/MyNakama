import { useEffect, useState } from 'react';
import { Btn, Card, Collapsible, SearchField, Select } from '@nakama/kit';
import { deleteNote, getMemoryNote, getMemoryTree, searchMemory, setNoteCategory, type MemoryCategory, type MemoryNote, type MemoryNoteMeta } from '../../api/memory.ts';
import { usePageVisible } from '../../hooks/usePageVisible.ts';
import { noteBlocks, type NoteBlock } from './notes.ts';
import { CATEGORY_LABELS, DATE_FILTERS, MEMORY_CATEGORIES, groupByCategory, visibleNotes, type DateFilter } from './grouping.ts';
import { MemoryMap } from './MemoryMap.tsx';

export const MEMORIES_SENTENCE = 'What your companion remembers, kept as plain notes in a folder on this computer, and they never leave it.';
export const WRITES_SENTENCE = 'You can move a note to another group or delete it, and Nakama always asks first.';
const EMPTY = 'Nothing yet. Your companion files what happens here as you spend time together.';
/** A note's blocks in the type roles: the note is read, never styled by hand. */
const BLOCK_CLASS: Record<NoteBlock['kind'], string> = {
  heading: 'text-card-title text-ink',
  subheading: 'text-body font-medium text-ink',
  item: 'text-body text-ink pl-3',
  quote: 'text-body text-ink-muted italic',
  paragraph: 'text-body text-ink',
};
const GROUP_CHOICES = MEMORY_CATEGORIES.map((c) => ({ id: c, label: CATEGORY_LABELS[c] }));
const DATE_CHOICES = DATE_FILTERS.map((d) => ({ id: d.id, label: d.label }));

type Pending = { kind: 'move' } | { kind: 'delete' } | null;

/**
 * Settings → More → Memories: what the companion remembers, grouped by domain with counts, under one
 * bar (search, a date filter, list or map). A note opens in place as text. The customer can move a
 * note to another group or delete it, each asked first. Nothing is drawn while the window is hidden,
 * and the map only when asked for.
 */
/** A note the list shows from the companion's notebook (the daemon lists them under this folder name). */
export const inNotebook = (path: string): boolean => path.startsWith('notebook/');
export const NOTEBOOK_NOTE_LINE = 'Written by your companion in its notebook. Change or remove it on the Notebook tab.';

export function MemoriesPanel() {
  const [notes, setNotes] = useState<MemoryNoteMeta[]>([]);
  const [hits, setHits] = useState<string[] | null>(null);
  const [query, setQuery] = useState('');
  const [date, setDate] = useState<DateFilter>('any');
  const [view, setView] = useState<'list' | 'map'>('list');
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [note, setNote] = useState<MemoryNote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [moveTo, setMoveTo] = useState<MemoryCategory>('topics');
  const visible = usePageVisible();

  useEffect(() => {
    const controller = new AbortController();
    getMemoryTree(controller.signal).then(
      (t) => setNotes(t.notes),
      (err: unknown) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'could not read memories');
      },
    );
    return () => controller.abort();
  }, []);

  if (!visible) return null;

  async function open(path: string) {
    setPending(null);
    if (openPath === path) {
      setOpenPath(null);
      setNote(null);
      return;
    }
    setOpenPath(path);
    try {
      const n = await getMemoryNote(path);
      setNote(n);
      setMoveTo(n.category);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not open the note');
    }
  }

  async function search(value: string) {
    setQuery(value);
    if (!value.trim()) {
      setHits(null);
      return;
    }
    try {
      setHits((await searchMemory(value)).hits.map((h) => h.path));
    } catch {
      setHits([]);
    }
  }

  async function confirmMove(n: MemoryNote) {
    try {
      const { category } = await setNoteCategory(n.path, moveTo);
      setNotes((all) => all.map((x) => (x.path === n.path ? { ...x, category } : x)));
      setNote({ ...n, category });
      setPending(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not move the note');
    }
  }

  async function confirmDelete(n: MemoryNote) {
    try {
      await deleteNote(n.path);
      setNotes((all) => all.filter((x) => x.path !== n.path));
      setOpenPath(null);
      setNote(null);
      setPending(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'could not delete the note');
    }
  }

  const groups = groupByCategory(visibleNotes(notes, { date, hits }));
  const opened = note && note.path === openPath ? note : null;

  const noteView = (n: MemoryNote) => (
    <div className="mt-1 mb-2 pl-3 flex flex-col gap-2">
      {noteBlocks(n.body).map((b, i) => (
        <p key={i} className={BLOCK_CLASS[b.kind]}>{b.kind === 'item' ? `• ${b.text}` : b.text}</p>
      ))}
      {/* A note of the companion's notebook is the notebook's to change: it files itself by its kind (F11). */}
      {inNotebook(n.path) ? <p className="text-caption text-ink-muted">{NOTEBOOK_NOTE_LINE}</p> : (
      <div className="flex flex-wrap items-center gap-2">
        <Select label="Group" hideLabel value={moveTo} choices={GROUP_CHOICES} onChange={(id) => setMoveTo(id)} />
        <Btn variant="secondary" disabled={moveTo === n.category} onClick={() => setPending({ kind: 'move' })}>Move</Btn>
        <Btn variant="quiet" onClick={() => setPending({ kind: 'delete' })}>Delete</Btn>
      </div>
      )}
      {pending?.kind === 'move' && (
        <div role="alertdialog" className="flex flex-wrap items-center gap-2">
          <span className="text-body text-ink">{`Move “${n.title}” to ${CATEGORY_LABELS[moveTo]}?`}</span>
          <Btn variant="primary" onClick={() => void confirmMove(n)}>Yes, move it</Btn>
          <Btn variant="quiet" onClick={() => setPending(null)}>Cancel</Btn>
        </div>
      )}
      {pending?.kind === 'delete' && (
        <div role="alertdialog" className="flex flex-wrap items-center gap-2">
          <span className="text-body text-ink">{`Delete “${n.title}”? The note is removed from your computer.`}</span>
          <Btn variant="danger" onClick={() => void confirmDelete(n)}>Yes, delete it</Btn>
          <Btn variant="quiet" onClick={() => setPending(null)}>Cancel</Btn>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body text-ink-muted">{MEMORIES_SENTENCE}</p>
      <div role="search" className="flex flex-wrap items-center gap-2">
        <span className="flex-1 min-w-48"><SearchField label="Search memories" value={query} onChange={(v) => void search(v)} /></span>
        <Select label="When" hideLabel value={date} choices={DATE_CHOICES} onChange={(id) => setDate(id as DateFilter)} />
        <Btn variant={view === 'list' ? 'primary' : 'secondary'} aria-pressed={view === 'list'} onClick={() => setView('list')}>List</Btn>
        <Btn variant={view === 'map' ? 'primary' : 'secondary'} aria-pressed={view === 'map'} onClick={() => setView('map')}>Map</Btn>
      </div>
      {view === 'map' ? (
        <MemoryMap
          onOpen={(path) => {
            setView('list');
            void open(path);
          }}
        />
      ) : notes.length === 0 ? (
        <p className="text-body text-ink-muted">{EMPTY}</p>
      ) : (
        <Card id="memory.notes" icon="layers" title="What it remembers">
          {groups.map((g) => (
            // Each list folds by itself inside the card (2026-11-23: "not just the main what-it-remembers
            // component but also the lists underneath"), and remembers how it was left.
            <Collapsible key={g.category} id={`memory.notes.${g.category}`} title={g.label} aside={String(g.count)}>
              <ul aria-label={g.label} className="flex flex-col gap-1">
                {g.notes.map((n) => (
                  <li key={n.path} className="flex flex-col items-start">
                    <Btn variant="quiet" aria-expanded={openPath === n.path} onClick={() => open(n.path)}>{n.title}</Btn>
                    {opened && opened.path === n.path ? noteView(opened) : null}
                  </li>
                ))}
              </ul>
            </Collapsible>
          ))}
        </Card>
      )}
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
      <p className="text-caption text-ink-muted">{WRITES_SENTENCE}</p>
    </div>
  );
}
