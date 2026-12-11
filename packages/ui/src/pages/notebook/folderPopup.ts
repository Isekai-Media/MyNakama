/**
 * The folder pop-up's words (round 2, ruling 4): pure, so the pop-up stays a thin render. It names the folder, the
 * action and the files that go; it says the yes, spoken or typed, is the other half; and, with the companion off, why the folder
 * cannot be changed.
 */
import type { PendingFolderOp } from '@nakama/contracts/secondBrain';
import { folderDeleteQuestion, folderRenameQuestion } from './notebookView.ts';

export const POPUP_TITLE = { delete: 'Delete this folder?', rename: 'Rename this folder?' } as const;
export const SPOKEN_HALF = 'Your companion asks you as well. The change runs only after you say yes, or type it in the talk box, AND click Yes here: neither alone is enough.';
export const WAITING_SPOKEN = 'Your Yes is in. The change runs once you also say yes, or type it in the talk box, when your companion asks.';
export const WAITING_POPUP = 'Your yes is in. Click Yes to run the change.';
export const NEEDS_COMPANION = 'Turn your companion on first: a folder is renamed or deleted only after it asks you and you say yes or type it in the talk box, and that needs it on. Nothing was changed.';
/** The most file names the pop-up lists; the count is always whole. */
const POPUP_FILES_SHOWN = 12;

/** The folder as the user knows it: in their notebook, or in the notes. */
const whereOf = (op: Pick<PendingFolderOp, 'root' | 'folder'>): string => (op.root === 'notebook' ? op.folder : `notes/${op.folder}`);

export function popupQuestion(op: PendingFolderOp): string {
  return op.action === 'delete' ? folderDeleteQuestion(whereOf(op), op.fileCount) : folderRenameQuestion(whereOf(op), op.to ?? '', op.fileCount);
}

/** The files named in the pop-up, and the line for the rest. */
export function popupFiles(op: PendingFolderOp): { shown: string[]; more: string | null } {
  const shown = op.files.slice(0, POPUP_FILES_SHOWN);
  const rest = op.fileCount - shown.length;
  return { shown, more: rest > 0 ? `and ${rest} more` : null };
}

/** The line under the question: what is still needed. */
export function popupState(op: PendingFolderOp): string {
  if (op.popup && !op.spoken) return WAITING_SPOKEN;
  if (op.spoken && !op.popup) return WAITING_POPUP;
  return SPOKEN_HALF;
}

/** The one operation the pop-up shows: the oldest still waiting. */
export const shownOp = (ops: readonly PendingFolderOp[]): PendingFolderOp | null => ops[0] ?? null;
