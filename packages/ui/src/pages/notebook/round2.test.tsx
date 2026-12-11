/**
 * Second brain round 2 in the app (2026-11-25): the Files list is read only, its root files on top; a folder is
 * renamed or deleted only by asking, behind the pop-up and the yes (spoken or typed); the pop-up names what goes.
 */
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import type { PendingFolderOp } from '@nakama/contracts/secondBrain';
import { NotebookPanel, deleteFileQuestion, FOLDER_ASKED, FOLDER_TWO_CONFIRMATIONS, NOTEBOOK_SENTENCE } from './NotebookPanel.tsx';
import { FolderConfirm } from './FolderConfirmPopup.tsx';
import { treeRows } from './notebookView.ts';
import { NEEDS_COMPANION, SPOKEN_HALF, WAITING_POPUP, WAITING_SPOKEN, popupFiles, popupQuestion, popupState, shownOp } from './folderPopup.ts';

const src = (file: string) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
const op = (over: Partial<PendingFolderOp> = {}): PendingFolderOp => ({
  id: 'aaaaaaa1', root: 'notebook', folder: 'projects/old-idea', action: 'delete', files: ['projects/old-idea/plan'], fileCount: 1,
  from: 'app', createdAt: 1, expiresAt: 2, spoken: false, popup: false, ...over,
});

it('criterion 5: the Files list has no delete-folder button; a folder is picked, and its change only asks', () => {
  const panel = src('./NotebookPanel.tsx');
  // The tree's folder row is a pick (and a fold), never a delete.
  const files = panel.slice(panel.indexOf('id="memory.notebook.files"'), panel.indexOf('id="memory.notebook.note"'));
  expect(files).not.toMatch(/Delete folder|deleteNotebookFolder/);
  expect(files).toContain('pickFolder(path)');
  expect(src('./NotebookTree.tsx')).not.toMatch(/Delete folder|deleteNotebookFolder/);
  // Nothing in the panel deletes a folder in one click any more: the change goes through the second brain's ask.
  expect(panel).not.toContain('deleteNotebookFolder');
  expect(panel).toContain("requestFolderChange({ in: 'notebook', path: picked, action");
  expect(renderToStaticMarkup(<NotebookPanel />)).not.toContain('Delete folder');
});

it('criterion 6: About Companion and About User sit at the top of the root, above the folders', () => {
  const rows = treeRows({
    folders: ['companions', 'projects'],
    files: [
      { path: 'companions/fox', ext: 'md', bytes: 1, updated: 1 },
      { path: 'about-user', ext: 'md', bytes: 1, updated: 1 },
      { path: 'about-companion', ext: 'md', bytes: 1, updated: 1 },
    ],
  });
  expect(rows.map((r) => r.path)).toEqual(['about-companion', 'about-user', 'companions', 'companions/fox', 'projects']);
});

it('ruling 4: the pop-up names the folder, the action and the files that go, and says both halves are needed', () => {
  expect(popupQuestion(op({ fileCount: 2, files: ['a', 'b'] }))).toBe('Delete the folder "projects/old-idea" and the 2 files in it?');
  expect(popupQuestion(op({ root: 'notes', folder: 'mind/chess', action: 'rename', to: 'mind/board-games' }))).toBe('Rename the folder "notes/mind/chess" to "mind/board-games"? The 1 file in it move with it.');
  expect(popupFiles(op({ fileCount: 20, files: Array.from({ length: 20 }, (_, i) => `f${i}`) }))).toMatchObject({ more: 'and 8 more' });
  expect(popupState(op())).toBe(SPOKEN_HALF);
  expect(popupState(op({ popup: true }))).toBe(WAITING_SPOKEN);
  expect(popupState(op({ spoken: true }))).toBe(WAITING_POPUP);
  expect(SPOKEN_HALF).toMatch(/neither alone is enough/);
  expect(shownOp([op({ id: 'aaaaaaa1' }), op({ id: 'aaaaaaa2' })])?.id).toBe('aaaaaaa1');
  expect(shownOp([])).toBeNull();
});

it('the on-screen yes (ruling, 2026-12-07: some users will not use the voice stack): every line that tells the streamer how to answer names typing in the talk box, and none says only out loud', () => {
  const answers = { SPOKEN_HALF, WAITING_SPOKEN, NEEDS_COMPANION, NOTEBOOK_SENTENCE, FOLDER_TWO_CONFIRMATIONS, FOLDER_ASKED };
  for (const [name, line] of Object.entries(answers)) {
    expect(line, name).toMatch(/\btyped?\b/i);
    expect(line, name).toMatch(/talk box/);
    expect(line, name).not.toMatch(/spoken words|yes out loud|asks you out loud/i);
  }
  expect(SPOKEN_HALF).toMatch(/neither alone is enough/);
  expect(NOTEBOOK_SENTENCE).toMatch(/chat never can/);
});

it('ruling 5: with the companion off the folder cannot be changed, and the panel says why', () => {
  expect(NEEDS_COMPANION).toMatch(/Turn your companion on first/);
  expect(src('./NotebookPanel.tsx')).toContain("err.why === 'needs_the_companion') setNeedsCompanion(true)");
});

it('the pop-up is mounted app-wide, its Yes is the confirm route and its Cancel the cancel route', () => {
  expect(src('../../components/Layout.tsx')).toContain('<FolderConfirmPopup />');
  const popup = src('./FolderConfirmPopup.tsx');
  expect(popup).toContain('confirmFolderChange(op.id)');
  expect(popup).toContain('cancelFolderChange(op.id)');
  // The kit's shared are-you-sure: no hand-rolled alertdialog in the notebook any more.
  expect(popup).toContain('<ConfirmDialog');
  for (const f of ['./FolderConfirmPopup.tsx', './NotebookPanel.tsx']) expect(src(f), f).not.toContain('role="alertdialog"');
  const api = src('../../api/secondBrain.ts');
  expect(api).toContain('/api/second-brain/pending/${encodeURIComponent(id)}/confirm');
  expect(api).not.toMatch(/notes_confirm/); // the spoken half is never sent from the app
});

it('the kit confirm: the pop-up names the folder, the action and its files, says neither alone is enough, Yes and Cancel', () => {
  const html = renderToStaticMarkup(<FolderConfirm op={op({ fileCount: 2, files: ['projects/old-idea/plan', 'projects/old-idea/notes'] })} busy={false} error={null} onYes={() => {}} onCancel={() => {}} />);
  expect(html).toContain('role="alertdialog"');
  expect(html).toContain('>Delete this folder?</h2>');
  expect(html).toContain('Delete the folder &quot;projects/old-idea&quot; and the 2 files in it?');
  expect(html).toContain('aria-label="The files that go"');
  expect(html).toContain('>projects/old-idea/notes</li>');
  expect(html).toContain('neither alone is enough');
  expect(html).toContain('>Yes</button>');
  expect(html).toMatch(/data-dialog-initial=""[^>]*>Cancel<\/button>/);
  // Once the pop-up's Yes is in, only Cancel is left, and the line says the spoken yes is still needed.
  const given = renderToStaticMarkup(<FolderConfirm op={op({ popup: true })} busy={false} error="Not done: gone." onYes={() => {}} onCancel={() => {}} />);
  expect(given).not.toContain('>Yes</button>');
  expect(given).toContain('>Cancel</button>');
  expect(given).toContain(WAITING_SPOKEN);
  expect(given).toContain('role="alert"');
});

it('the notes deletions ask through the kit: a file delete is a ConfirmDialog (Delete, Keep), companion-off is a Dialog with OK', () => {
  expect(deleteFileQuestion('games/zelda')).toBe('Delete "games/zelda"? It is removed from this computer.');
  const panel = src('./NotebookPanel.tsx');
  const ask = panel.slice(panel.indexOf('<ConfirmDialog'), panel.indexOf('/>', panel.indexOf('<ConfirmDialog')));
  for (const s of ['title={DELETE_FILE_TITLE}', 'confirmLabel="Delete"', 'cancelLabel="Keep"', 'deleteNotebookFile(confirm.path)', 'onCancel={() => setConfirm(null)}']) expect(ask).toContain(s);
  expect(panel).toMatch(/<Dialog\s+open=\{needsCompanion\}[\s\S]*?\{NEEDS_COMPANION\}/);
});
