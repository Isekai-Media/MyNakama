import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, EmptyState, IconBtn, ListRow } from '@nakama/kit';
import { getMemoryTree } from '../../api/memory.ts';
import { MEMORY_PATH } from '../memory/label.ts';

/** Memory at a glance: how much the companion has written down, and the way to read it. The Overview has no
 *  Streamer card: live connection and chat live in the Streamer section. */
export function MemoryCard({ connected, className }: { connected: boolean; className: string }) {
  const navigate = useNavigate();
  const [notes, setNotes] = useState<number | null>(null);

  useEffect(() => {
    if (!connected) return undefined;
    const controller = new AbortController();
    getMemoryTree(controller.signal)
      .then((tree) => setNotes(tree.notes.length))
      .catch(() => {
        if (!controller.signal.aborted) setNotes(null);
      });
    return () => controller.abort();
  }, [connected]);

  return (
    <Card
      icon="layers"
      title="Memory"
      subtitle="Your companion's long-term context."
      aside={<IconBtn icon="popOut" label="Open Memory" onClick={() => navigate(MEMORY_PATH)} />}
      className={className}
    >
      {notes ? (
        <ListRow
          icon="sparkle"
          title={`${notes} ${notes === 1 ? 'note' : 'notes'}`}
          detail="What your companion remembers from your conversations, events and notes."
          wrap
        />
      ) : (
        <EmptyState icon="sparkle" title="Your next stream starts the story" body="Nakama builds shared memory from your conversations, events and notes." />
      )}
    </Card>
  );
}
