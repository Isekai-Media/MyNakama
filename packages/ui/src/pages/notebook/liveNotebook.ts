/**
 * The Notebook tab, live: a note the companion writes shows the moment it
 * is written, with no reload. It is the Memory section's own rule, a read on a timer while the page is visible and
 * never the WebSocket (`pages/memory/poll.ts`), so the tab shows what is ON DISK. A tree that did not change is not
 * handed on again, so an open edit is never disturbed by a read.
 */
import type { NotebookFile, NotebookTree } from '../../api/notebook.ts';
import { pollWhileVisible, type VisibilitySource } from '../memory/poll.ts';

const signature = (t: NotebookTree): string => JSON.stringify([
  t.files.map((f) => [f.path, f.updated, f.bytes, f.skipped ?? '']), t.folders, t.active, t.askBeforeKeeping,
  t.reminders.map((r) => [r.path, r.state]),
]);

export function watchNotebook(deps: { doc: VisibilitySource; read: () => Promise<NotebookTree>; onTree: (tree: NotebookTree) => void; everyMs?: number }): () => void {
  let last: string | null = null;
  return pollWhileVisible(deps.doc, async () => {
    const tree = await deps.read();
    const sig = signature(tree);
    if (sig === last) return;
    last = sig;
    deps.onTree(tree);
  }, deps.everyMs);
}

/** The open file changed on disk since it was read (the voice added a line): read it again. */
export function openIsStale(open: NotebookFile | null, tree: NotebookTree): boolean {
  if (!open) return false;
  const now = tree.files.find((f) => f.path === open.path);
  return now !== undefined && now.updated !== open.updated;
}
