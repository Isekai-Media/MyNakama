/** The words of Settings → Notes folder (KR2): plain, one idea each; the panel draws them. Every path is said through
 *  `show` (lib/displayPath.ts), so no line ever holds the home folder. */
import type { ChangeMode, KnowledgeView } from '../../../api/knowledge.ts';
import type { RecordStatus } from '../../../api/record.ts';

export const KNOWLEDGE_SENTENCE = "Everything your companion learns is kept as plain notes in this folder, which is yours to read, back up or take with you.";
export const KNOWLEDGE_FAILED = 'The notes folder could not be read; try again in a moment.';
export const NOTES_FIELD = 'Use another folder';
export const NOTES_FIELD_HINT = 'Type the whole folder, or leave it empty to go back to the default folder.';
export const NOTES_PLACEHOLDER = 'The default folder';
export const ONLY_NOTES_MOVE = 'This moves the notes only; the memory file stays where it is.';
export const OLD_FOLDER_KEPT = 'Your old folder is never deleted.';
const DEFAULT_LABEL = 'Default';

/** The three ways to change the folder, in the order offered; the user picks, none is chosen for them. */
export const CHANGE_ORDER: readonly ChangeMode[] = ['move', 'copy', 'fresh'];
export const MODE_COPY: Record<ChangeMode, { label: string; sentence: string }> = {
  move: { label: 'Move', sentence: 'Copy everything to the new folder and write there from now on; a note in the old folder says where it went.' },
  copy: { label: 'Copy', sentence: 'Copy everything to the new folder and write there from now on; the old folder stays as a backup.' },
  fresh: { label: 'Start fresh', sentence: 'Start an empty second brain in the new folder; the old notes stay where they are.' },
};

const UNITS = ['B', 'KB', 'MB', 'GB'] as const;
const STEP = 1024;

export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= STEP && unit < UNITS.length - 1) {
    value /= STEP;
    unit++;
  }
  return unit === 0 ? `${value} ${UNITS[0]}` : `${value.toFixed(1)} ${UNITS[unit]}`;
}

/** A path said for the screen (lib/displayPath.ts): never the home folder. */
export type ShowPath = (path: string) => string;

/** The folder line: the chosen folder, or "Default · <the folder it resolves to>". */
export function pathLine(view: KnowledgeView, show: ShowPath): string {
  return view.isDefault ? `${DEFAULT_LABEL} · ${show(view.root)}` : show(view.configured ?? view.root);
}

export function countLine(view: KnowledgeView): string {
  return `${view.notes} ${view.notes === 1 ? 'note' : 'notes'} · ${formatBytes(view.bytes)}`;
}

/** The memory store's card (memory slice R5): the one file that holds everything said. */
export const STORE_SENTENCE = 'Everything said on your stream (chat, your mic, your companion and stream events) is saved in one file on this computer.';
export const STORE_OFF_LINE = 'The memory store is not running, so nothing is being saved.';
export const STORE_FAILED = 'The memory file could not be read; try again in a moment.';
export const SAVING_LABEL = 'Save what is said';
export const SAVING_OFF_NOTE = 'Saving is off, so nothing said is being saved. A line or a viewer you hide stays hidden, and that is still kept.';
export const CLOUD_STORE_WARNING = 'This file is in a folder that syncs with OneDrive. A sync can copy the file while Nakama is writing it, which can damage it.';
export const MOVE_TO_PRIVATE = "Move it to Nakama's private folder";
export const STORE_IN_PRIVATE = "The file is kept in Nakama's private folder.";

type StoreOn = Extract<RecordStatus, { on: true }>;

/** The file's size and rows. */
export function storeLine(status: StoreOn): string {
  return `${formatBytes(status.bytes)} · ${status.rows} ${status.rows === 1 ? 'row' : 'rows'}`;
}

/** Where one click would put the file, and what happens to the one in the synced folder. */
export function privateLine(status: StoreOn, show: ShowPath): string {
  return `It would be kept at ${show(status.privatePath ?? '')}. The file in your synced folder is left where it is.`;
}

/** What the streamer should know about this folder, in plain words (empty when nothing). */
export function knowledgeNotices(view: KnowledgeView, show: ShowPath): string[] {
  const out: string[] = [];
  if (view.fallback) {
    const chosen = view.configured ? show(view.configured) : 'your chosen folder';
    out.push(`Your companion can't use ${chosen} right now (${view.reason ?? 'it was refused'}), so it is writing to ${show(view.root)} until that folder can be used again.`);
  }
  if (view.flags.includes('removable')) out.push('This folder is on a removable drive: if it is unplugged when Nakama starts, your companion writes to the default folder until it is back.');
  if (view.flags.includes('cloud')) out.push('This folder syncs with OneDrive: a sync can change a note while your companion writes it, so a folder outside OneDrive is safer.');
  return out;
}
