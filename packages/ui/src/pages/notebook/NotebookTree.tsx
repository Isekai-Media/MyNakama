import { Btn, Icon } from '@nakama/kit';
import type { NotebookTree as Tree } from '../../api/notebook.ts';
import { filesInFolder, indentClass, treeRows, visibleRows, type TreeRow } from './notebookView.ts';

/**
 * The Notebook's Files list as a tree that folds: a folder is its name with a caret and a
 * folder icon, never a trailing slash, and the count of files under it; its children sit indented under it and show only
 * while it is open. Folders start folded and the list scrolls inside the card, so hundreds of files stay readable.
 * A press on a folder folds or unfolds it and picks it (the panel's folder pane); a press on a file opens it.
 */
export function NotebookTree({ tree, open, picked, onFolder, onFile }: {
  tree: Tree;
  open: ReadonlySet<string>;
  picked: string | null;
  onFolder: (path: string) => void;
  onFile: (path: string) => void;
}) {
  /** One folder row: a caret that turns with the fold, the folder icon, the name, and the count of files under it. */
  const folder = (r: TreeRow) => {
    const unfolded = open.has(r.path);
    const count = filesInFolder(tree.files, r.path);
    return (
      <>
        <Btn variant="quiet" aria-expanded={unfolded} aria-pressed={picked === r.path} onClick={() => onFolder(r.path)}
          icon={<span className="flex items-center gap-1"><Icon name={unfolded ? 'chevronDown' : 'chevronRight'} size="sm" /><Icon name="folder" size="sm" /></span>}>
          {r.name}
        </Btn>
        <span className="text-caption text-ink-muted">{count}</span>
      </>
    );
  };
  return (
    <ul className="flex flex-col gap-1 max-h-96 overflow-y-auto" aria-label="Notebook files">
      {visibleRows(treeRows(tree), open).map((r) => (
        <li key={`${r.kind}:${r.path}`} className={`flex items-center gap-2 ${indentClass(r.depth)}`}>
          {r.kind === 'folder' ? folder(r) : (
            <Btn variant="quiet" disabled={r.skipped} onClick={() => onFile(r.path)}>
              {`${r.name}${tree.active === r.path ? ' (active)' : ''}${r.note ? ` (${r.note})` : ''}`}
            </Btn>
          )}
        </li>
      ))}
    </ul>
  );
}
