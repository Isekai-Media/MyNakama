import { useEffect, useState } from 'react';
import { Btn, Card, EmptyState, ListRow } from '@nakama/kit';
import { NO_STREAM, getRecordSessions, getSessionLines, type RecordLine, type RecordSession } from '../../api/record.ts';
import { streamDetail, streamState, streamTitle } from '../../adapters/memoryTimeline.ts';
import { LinesCard } from './LinesCard.tsx';
import { StreamPageButton } from './StreamPage.tsx';
import { OUTSIDE_STREAM, READ_FAILED } from './memoryView.ts';
import { usePaged } from './usePaged.ts';

type Open = { id: number; title: string; detail?: string };

/** The library row's one action: read this list, or say it is the one being read. */
function ReadBtn({ reading, onRead }: { reading: boolean; onRead: () => void }) {
  return <Btn variant={reading ? 'primary' : 'secondary'} aria-pressed={reading} onClick={onRead}>{reading ? 'Reading' : 'Read'}</Btn>;
}

/**
 * Sessions (the tab id and the card ids keep their old `streams` names, rule 4): the library (every saved
 * session, newest first, and the lines said outside any session) and the reading pane, the chosen session as one
 * timeline. A session runs from Start to Stop, on the desktop (`persona-on`) or live (a stream is a session too). The
 * newest session opens by itself once the library has answered.
 */
export function StreamsTab({ fresh, detail }: { fresh: readonly RecordLine[]; detail: boolean }) {
  const list = usePaged<RecordSession>((last, signal) => getRecordSessions(last?.id, signal), 'streams');
  const [open, setOpen] = useState<Open | null>(null);
  const known = list.rows;
  const reload = list.reload;
  // A row saved in a session this list does not hold yet: the session is new, so the list is read again.
  const unknown = fresh.some((r) => r.session !== null && !known.some((s) => s.id === r.session));
  useEffect(() => { if (unknown && known.length > 0) reload(); }, [unknown, known.length, reload]);
  const first = known[0];
  useEffect(() => { if (first && open === null) setOpen({ id: first.id, title: streamTitle(first), detail: streamDetail(first) }); }, [first, open]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 items-start gap-gutter">
        <Card
          id="memory.streams"
          icon="layers"
          title="Sessions"
          subtitle="Every session saved, from Start to Stop, newest first."
          loading={!list.loaded}
          actions={list.more && list.rows.length > 0 ? <Btn variant="secondary" onClick={list.next}>Older sessions</Btn> : undefined}
        >
          {list.failed && list.rows.length > 0 && <p role="alert" className="text-caption text-action">{READ_FAILED}</p>}
          {list.rows.length === 0 && (list.failed
            ? <EmptyState icon="clock" title="Waiting for the memory file" body="Sessions show here once Nakama can read the file again." />
            : <EmptyState icon="broadcast" title="No sessions saved yet" body="A session is saved here from the moment your companion starts." />)}
          {list.rows.map((s) => {
            const title = streamTitle(s);
            const detailLine = streamDetail(s);
            return (
              <ListRow key={s.id} icon="broadcast" title={title} detail={detailLine} state={streamState(s)}
                action={<ReadBtn reading={open?.id === s.id} onRead={() => setOpen({ id: s.id, title, detail: detailLine })} />} />
            );
          })}
          <ListRow icon="mic" title={OUTSIDE_STREAM} detail="Said while no session was running."
            action={<ReadBtn reading={open?.id === NO_STREAM} onRead={() => setOpen({ id: NO_STREAM, title: OUTSIDE_STREAM })} />} />
        </Card>
      {open ? (
        <LinesCard
          id="memory.stream-lines"
          icon="chat"
          className="lg:col-span-2"
          title={open.title}
          subtitle={open.detail}
          listKey={`s${open.id}:${detail}`}
          fresh={fresh}
          newestFirst={false}
          action={open.id === NO_STREAM ? undefined : <StreamPageButton id={open.id} />}
          belongs={(r) => (open.id === NO_STREAM ? r.session === null : r.session === open.id)}
          read={(last, signal) => getSessionLines(open.id, { after: last?.id, detail }, signal)}
        />
      ) : (
        <Card id="memory.stream-lines" icon="chat" title="Timeline" subtitle="Who said what, and what happened, in order." className="lg:col-span-2" loading={!list.loaded}>
          {list.failed
            ? <EmptyState icon="clock" title="Waiting for the memory file" body="The timeline shows here once Nakama can read the file again." />
            : <EmptyState icon="chat" title="Choose a session" body="Pick a session to read it as one timeline." />}
        </Card>
      )}
    </div>
  );
}
