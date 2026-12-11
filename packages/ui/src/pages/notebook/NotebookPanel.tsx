import { useCallback, useEffect, useState } from 'react';
import {
  deleteNotebookFile, dismissReminder, getNotebook, getNotebookFile, saveNotebookFile,
  setActiveNote, setAskBeforeKeeping, type NotebookFile, type NotebookTree as TreeView,
} from '../../api/notebook.ts';
import { Btn, Card, ConfirmDialog, Dialog, TextField, Toggle } from '@nakama/kit';
import { requestFolderChange, SecondBrainError } from '../../api/secondBrain.ts';
import { filesInFolder, showNote, toggled, withAncestors } from './notebookView.ts';
import { NotebookTree } from './NotebookTree.tsx';
import { NoteMarkdown } from './NoteMarkdown.tsx';
import { NEEDS_COMPANION } from './folderPopup.ts';
import { openIsStale, watchNotebook } from './liveNotebook.ts';
import { NOTEBOOK_SUBTITLE } from '../memory/secondBrainLabels.ts';

export const NOTEBOOK_SENTENCE =
  'Your companion keeps its own notebook in the Nakama folder on this computer. Only your own words, spoken or typed in the talk box, can add to it, or its own suggestion once you say yes or type it; chat never can. You can read, edit and delete everything here.';
export const ASK_LABEL = 'Ask before keeping';
/** The ask switch in full, every claim pinned by the daemon's askSettingWords.test.ts; shown as the switch's hover hint. */
const ASK_HINT = 'For "remember this", your companion says what it would keep and waits for your yes. Turned off, it keeps your own words at once, but still asks for a named note, a reminder or a note about a person. Adding a line to a note in your own words, spoken or typed, saves at once either way and is said aloud; a line about a person, a change or a delete still asks.';
/** The ask switch in one or two plain sentences, on screen beside it. */
export const ASK_PLAIN = 'When you say or type "remember this", your companion tells you what it would keep and waits for your yes. Turn this off and it keeps it at once, in your own words.';
const EMPTY_TREE: TreeView = { files: [], folders: [], active: null, askBeforeKeeping: true, reminders: [] };

type Confirm = { kind: 'file'; path: string } | null;
const FILES_READ_ONLY = 'Pick a file to read it, or a folder to rename or delete it.';
export const FOLDER_TWO_CONFIRMATIONS = 'A folder is renamed or deleted only after two confirmations: you say yes to your companion or type it in the talk box, and you click Yes in the app here.';
const filesLine = (n: number): string => `${n} ${n === 1 ? 'file' : 'files'} in this folder.`;
export const FOLDER_ASKED = 'Asked. Say yes to your companion or type it in the talk box, and answer the pop-up.';
const NEEDS_COMPANION_TITLE = 'The folder cannot be changed now';
export const DELETE_FILE_TITLE = 'Delete this file?';
export const deleteFileQuestion = (name: string): string => `Delete "${name}"? It is removed from this computer.`;

/**
 * The Memory section's Notebook tab: the one way the owner sees the companion's notebook now that it is in
 * the app's data folder. The folder tree, read only (round 2: About Companion and About User on top, no delete in it);
 * one file's text read as markdown (`NoteMarkdown`: headings, tables, lists, paragraphs; each entry's when and by whom); New file, Edit and Delete file (asked in place first); a picked
 * folder's Rename and Delete, which only ASK: the change waits for the yes, spoken or typed, and the pop-up
 * (`FolderConfirmPopup`), and with the companion off it cannot be made, and the pop-up says why; Set as active; the
 * Reminders list; and the ask switch. The Files list is a tree that folds (`NotebookTree`); no button opens
 * the folder in the file manager. Every write is the owner's, through the daemon.
 */
export function NotebookPanel() {
  const [tree, setTree] = useState<TreeView>(EMPTY_TREE);
  const [open, setOpen] = useState<NotebookFile | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(() => new Set());
  const [renameTo, setRenameTo] = useState('');
  const [asked, setAsked] = useState<string | null>(null);
  const [needsCompanion, setNeedsCompanion] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    getNotebook().then((t) => { setTree(t); setError(null); }, () => setError('The notebook could not be read.'));
  }, []);
  useEffect(() => { reload(); }, [reload]);
  // Live (criterion 4): a note the companion writes shows on the next read while the tab is visible, with no reload.
  useEffect(() => watchNotebook({ doc: document, read: () => getNotebook(), onTree: (t) => { setTree(t); setError(null); } }), []);
  // The open file is read again when the voice added to it, never while the owner is editing it.
  useEffect(() => {
    if (draft === null && open && openIsStale(open, tree)) getNotebookFile(open.path).then(setOpen, () => undefined);
  }, [tree, open, draft]);

  // A folder that was renamed or deleted (both confirmations given) leaves the pane.
  useEffect(() => { if (picked && !tree.folders.includes(picked)) { setPicked(null); setAsked(null); } }, [tree, picked]);

  const act = (run: () => Promise<unknown>, after?: () => void) => {
    run().then(() => { after?.(); reload(); }, (err: Error) => setError(`Not done: ${err.message.replace(/_/g, ' ')}.`));
  };
  const pickFolder = (path: string) => {
    setOpen(null); setDraft(null); setConfirm(null); setAsked(null); setPicked(path); setRenameTo(path);
  };
  // A folder change is only ASKED here: it waits for the yes (spoken or typed) and the pop-up. With the companion off it is
  // refused, and the pop-up says why.
  const askFolder = (action: 'delete' | 'rename') => {
    if (!picked) return;
    setAsked(null); setError(null);
    requestFolderChange({ in: 'notebook', path: picked, action, ...(action === 'rename' ? { to: renameTo.trim() } : {}) }).then(
      () => setAsked(FOLDER_ASKED),
      (err: unknown) => {
        if (err instanceof SecondBrainError && err.why === 'needs_the_companion') setNeedsCompanion(true);
        else setError(`Not asked: ${err instanceof Error ? err.message.replace(/_/g, ' ') : 'the folder could not be changed'}.`);
      },
    );
  };
  const openFile = (path: string) => {
    setDraft(null); setConfirm(null); setPicked(null); setOpenFolders((s) => withAncestors(s, path));
    getNotebookFile(path).then(setOpen, () => setError('That file could not be read.'));
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body font-medium text-ink">{NOTEBOOK_SUBTITLE}</p>
      <p className="text-caption text-ink-muted">{NOTEBOOK_SENTENCE}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Toggle label={ASK_LABEL} checked={tree.askBeforeKeeping} hint={ASK_HINT} onChange={(on) => act(() => setAskBeforeKeeping(on))} />
        <span className="text-caption text-ink-muted flex-1 min-w-48">{ASK_PLAIN}</span>
      </div>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
      <div className="grid gap-3 md:grid-cols-3">
        <span className="md:col-span-1 min-w-0">
          <Card id="memory.notebook.files" icon="layers" title="Files">
            <div className="flex items-end gap-2">
              <TextField label="New file name" hideLabel placeholder="games/zelda" value={newName} onChange={setNewName} />
              <span className="shrink-0"><Btn variant="secondary" disabled={!newName.trim()} onClick={() => act(() => saveNotebookFile(newName.trim(), ''), () => { openFile(newName.trim().toLowerCase()); setNewName(''); })}>New file</Btn></span>
            </div>
            <NotebookTree tree={tree} open={openFolders} picked={picked} onFolder={(path) => { setOpenFolders((s) => toggled(s, path)); pickFolder(path); }} onFile={(path) => openFile(path)} />
            {tree.reminders.length > 0 && (
              <div className="flex flex-col gap-1">
                <h3 className="text-eyebrow text-ink-muted">Reminders</h3>
                {tree.reminders.map((r) => (
                  <div key={r.path} className="flex items-center gap-2">
                    <span className="text-caption text-ink flex-1 break-all">{`${showNote(r.path)} · ${r.remind} · ${r.state}`}</span>
                    <Btn variant="secondary" onClick={() => act(() => dismissReminder(r.path))}>Dismiss</Btn>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </span>
        <span className="md:col-span-2 min-w-0">
          <Card id="memory.notebook.note" icon={picked ? 'folder' : 'edit'} title={picked ? `${showNote(picked)}/` : open ? showNote(open.path, open.ext) : 'Notebook'}>
            <Dialog
              open={needsCompanion}
              title={NEEDS_COMPANION_TITLE}
              icon="info"
              onCancel={() => setNeedsCompanion(false)}
              actions={<Btn variant="secondary" onClick={() => setNeedsCompanion(false)}>OK</Btn>}
            >
              <p className="text-body text-ink">{NEEDS_COMPANION}</p>
            </Dialog>
            {confirm && (
              <ConfirmDialog
                title={DELETE_FILE_TITLE}
                question={deleteFileQuestion(showNote(confirm.path))}
                confirmLabel="Delete"
                cancelLabel="Keep"
                onConfirm={() => act(() => deleteNotebookFile(confirm.path), () => { setConfirm(null); setOpen(null); })}
                onCancel={() => setConfirm(null)}
              />
            )}
            {picked ? (
              <div className="flex flex-col gap-3">
                <p className="text-body text-ink">{filesLine(filesInFolder(tree.files, picked))}</p>
                <p className="text-caption text-ink-muted">{FOLDER_TWO_CONFIRMATIONS}</p>
                <div className="flex flex-wrap items-end gap-2">
                  <TextField label="New folder name" value={renameTo} onChange={setRenameTo} />
                  <span className="shrink-0"><Btn variant="secondary" disabled={!renameTo.trim() || renameTo.trim().toLowerCase() === picked} onClick={() => askFolder('rename')}>Rename folder</Btn></span>
                </div>
                <span><Btn variant="danger" onClick={() => askFolder('delete')}>Delete folder</Btn></span>
                {asked && <p role="status" className="text-caption text-ink-muted">{asked}</p>}
              </div>
            ) : !open ? (
              <p className="text-body text-ink-muted">{FILES_READ_ONLY}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Btn variant="secondary" onClick={() => act(() => setActiveNote(tree.active === open.path ? null : open.path))}>
                    {tree.active === open.path ? 'Not active' : 'Set as active'}
                  </Btn>
                  {draft === null && <Btn variant="secondary" onClick={() => setDraft(open.text ?? '')}>Edit</Btn>}
                  <Btn variant="quiet" onClick={() => setConfirm({ kind: 'file', path: open.path })}>Delete file</Btn>
                </div>
                {open.text === undefined ? (
                  <p className="text-body text-ink-muted">This file is too big or a link, so the companion never reads it.</p>
                ) : draft !== null ? (
                  <>
                    <TextField label={showNote(open.path, open.ext)} hideLabel multiline value={draft} onChange={setDraft} />
                    <div className="flex gap-2">
                      <Btn variant="primary" onClick={() => act(() => saveNotebookFile(open.path, draft, open.ext), () => openFile(open.path))}>Save</Btn>
                      <Btn variant="quiet" onClick={() => setDraft(null)}>Cancel</Btn>
                    </div>
                  </>
                ) : (
                  <NoteMarkdown text={open.text} ext={open.ext} />
                )}
              </>
            )}
          </Card>
        </span>
      </div>
    </div>
  );
}
