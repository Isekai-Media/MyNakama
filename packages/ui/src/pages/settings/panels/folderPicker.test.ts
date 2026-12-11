/** The knowledge folder's Browse… (KR2 step 2): the Tauri folder picker, folders only and one at a time; outside the
 *  desktop app there is no picker and the text field alone does the job. */
import { afterEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ tauri: false, open: vi.fn() }));
vi.mock('../../../lib/daemon.ts', () => ({ isTauri: () => h.tauri }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: h.open }));
import { folderPicker, pickFolder } from './folderPicker.ts';

afterEach(() => { h.tauri = false; h.open.mockReset(); });

it('outside the desktop app there is no Browse…', () => {
  expect(folderPicker()).toBeUndefined();
});

it('in the desktop app it opens a folder-only picker and returns the chosen folder', async () => {
  h.tauri = true;
  h.open.mockResolvedValue('D:\\Notes');
  expect(folderPicker()).toBe(pickFolder);
  expect(await pickFolder()).toBe('D:\\Notes');
  expect(h.open).toHaveBeenCalledWith({ directory: true, multiple: false, title: 'Choose the notes folder' });
});

it('a cancelled picker changes nothing', async () => {
  h.open.mockResolvedValue(null);
  expect(await pickFolder()).toBeNull();
  h.open.mockResolvedValue(['a', 'b']);
  expect(await pickFolder()).toBeNull();
});
