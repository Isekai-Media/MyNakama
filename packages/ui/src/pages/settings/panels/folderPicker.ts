/**
 * The notes folder's Browse… (KR2 step 2): the desktop app's native folder picker (`tauri-plugin-dialog`, pinned;
 * the capability grants `dialog:allow-open` only). It only fills the text field: the daemon still validates the folder
 * and the path-change dialog still asks Move / Copy / Start fresh. Outside the desktop app there is no picker.
 */
import { isTauri } from '../../../lib/daemon.ts';

const PICKER_TITLE = 'Choose the notes folder';

/** Ask for one folder; null when the picker is cancelled. */
export async function pickFolder(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({ directory: true, multiple: false, title: PICKER_TITLE });
  return typeof picked === 'string' ? picked : null;
}

/** The Browse… action in the desktop app, nothing elsewhere. */
export function folderPicker(): (() => Promise<string | null>) | undefined {
  return isTauri() ? pickFolder : undefined;
}
