import { useCallback, useEffect, useState } from 'react';
import { Btn, Card, Collapsible, EmptyState, ListRow } from '@nakama/kit';
import { getNote, getNotesTree, getPillarNotes, type IndexedNote, type NoteRead, type NotesTreeView } from '../../api/secondBrain.ts';
import { NoteMarkdown } from '../notebook/NoteMarkdown.tsx';
import { pollWhileVisible } from './poll.ts';
import { countLine, dayNotes, dayOf, pillarViews, type PillarView } from './notesView.ts';
import { GeneralCard } from './GeneralCard.tsx';
import { MemoriesCard } from './MemoriesCard.tsx';
import { SECOND_BRAIN_SUBTITLE } from './secondBrainLabels.ts';

const NOTES_TAB_SENTENCE = 'What your companion has learned, filed under your pillars as plain notes in your Nakama folder. One note per day keeps what each day of streaming held.';
export const NOTES_TAB_WRITES = 'To add, change, move or delete a note or a folder, ask your companion, or type it in the talk box: its Data Scientist is the only hand on the notes.';
const EMPTY_TREE: NotesTreeView = { pillars: [] };

/**
 * Memory → Second brain (the Second brain tab: General beside the pillars, `GeneralCard`; the pillars, the days and What I learned are tabs of one `MemoriesCard`): the pillars at the top level,
 * each with its own page, its threads and its notes; the day view below them, one note per date; and the open note in
 * the reading pane. Read only: every change is a job for the companion's Data Scientist. It reads again on a timer
 * while the page is visible (the Memory section's rule), never from the socket.
 */
export function NotesTab() {
  const [tree, setTree] = useState<NotesTreeView>(EMPTY_TREE);
  const [notesOf, setNotesOf] = useState<Record<string, IndexedNote[]>>({});
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState<NoteRead | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async (signal?: AbortSignal) => {
    try {
      const t = await getNotesTree(signal);
      const lists = await Promise.all(t.pillars.map(async (p) => [p.id, (await getPillarNotes(p.id, signal)).notes] as const));
      if (signal?.aborted) return;
      setTree(t); setNotesOf(Object.fromEntries(lists)); setLoaded(true); setError(null);
    } catch {
      if (!signal?.aborted) { setLoaded(true); setError('The notes could not be read.'); }
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void read(controller.signal);
    const stop = pollWhileVisible(document, () => read(controller.signal));
    return () => { stop(); controller.abort(); };
  }, [read]);

  const openNote = (n: IndexedNote) => {
    if (open?.note?.path === n.path) { setOpen(null); return; }
    getNote(n.path).then(setOpen, () => setError('That note could not be read.'));
  };
  const row = (n: IndexedNote, detail?: string) => (
    <ListRow key={n.path} icon="edit" title={n.title} detail={detail ?? n.updated?.slice(0, 10)}
      action={<Btn variant={open?.note?.path === n.path ? 'primary' : 'secondary'} aria-pressed={open?.note?.path === n.path} onClick={() => openNote(n)}>{open?.note?.path === n.path ? 'Reading' : 'Read'}</Btn>} />
  );
  const pillar = (p: PillarView) => (
    <Collapsible key={p.id} id={`memory.notes.pillar.${p.id}`} title={p.title} aside={countLine(p.count)}>
      <div className="flex flex-col gap-1" aria-label={p.title}>
        {p.page && row(p.page, 'What this pillar holds')}
        {p.threads.map((t) => (
          <Collapsible key={t.slug} id={`memory.notes.thread.${p.id}.${t.slug}`} title={t.title} aside={countLine(t.notes.length)}>
            <div className="flex flex-col gap-1">{t.notes.map((n) => row(n))}</div>
          </Collapsible>
        ))}
        {p.loose.map((n) => row(n))}
        {p.alsoFeeds.length > 0 && (
          <Collapsible id={`memory.notes.also.${p.id}`} title="Also feeds this pillar" aside={countLine(p.alsoFeeds.length)}>
            <div className="flex flex-col gap-1">{p.alsoFeeds.map((n) => row(n, `Filed in ${n.path.split('/')[0]}`))}</div>
          </Collapsible>
        )}
      </div>
    </Collapsible>
  );
  const pillars = pillarViews(tree, notesOf);
  const days = dayNotes(notesOf);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body font-medium text-ink">{SECOND_BRAIN_SUBTITLE}</p>
      <p className="text-caption text-ink-muted">{NOTES_TAB_SENTENCE}</p>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
      <div className="grid grid-cols-1 lg:grid-cols-3 items-start gap-gutter">
        <div className="flex flex-col gap-gutter min-w-0">
          <GeneralCard />
          <MemoriesCard
            loading={!loaded}
            pillars={pillars.length === 0
              ? <EmptyState icon="layers" title="No pillars yet" body="Mind, Body and Soul are made the first time Nakama starts." />
              : pillars.map(pillar)}
            days={days.length === 0
              ? <EmptyState icon="clock" title="No days yet" body="When a stream ends, its day gets one note here." />
              : days.map((n) => row(n, dayOf(n)))}
          />
        </div>
        <Card id="memory.notes.reading" icon="edit" title={open?.note?.title ?? 'Note'} subtitle={open?.note ? open.note.path.replace(/\.md$/, '') : undefined} className="lg:col-span-2">
          {open ? (
            // The note read as Markdown on the kit's text rules, the Notebook's own reader: one reader, two places.
            <NoteMarkdown text={open.body} ext="md" />
          ) : <EmptyState icon="edit" title="Choose a note" body="Pick a note from a pillar or a day to read it." />}
        </Card>
      </div>
      <p className="text-caption text-ink-muted">{NOTES_TAB_WRITES}</p>
    </div>
  );
}
