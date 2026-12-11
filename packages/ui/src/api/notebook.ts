/**
 * The Notebook page's client. Only `pages/notebook/` imports this (a test holds it): the overlay pages
 * OBS loads never do, so a page on stream can never reach the notebook. Every write sends `x-nakama-ui: 1` and a
 * JSON body (security § 4); nothing writes on a GET.
 */
import { daemonHttpUrl } from '../lib/daemon.ts';

export type NoteExt = 'md' | 'txt';
export interface NotebookFileMeta { path: string; ext: NoteExt; bytes: number; updated: number; skipped?: 'link' | 'too_big' }
export interface NotebookFile extends NotebookFileMeta { text?: string }
export interface ReminderRow { path: string; remind: string; state: 'pending' | 'reminded' | 'missed' }
export interface NotebookTree {
  files: NotebookFileMeta[];
  folders: string[];
  active: string | null;
  askBeforeKeeping: boolean;
  reminders: ReminderRow[];
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (!res.ok) {
    let why = `notebook ${res.status}`;
    try { why = ((await res.json()) as { error?: string }).error ?? why; } catch { /* keep the status */ }
    throw new Error(why);
  }
  return (await res.json()) as T;
}

const write = <T>(method: 'PUT' | 'POST' | 'DELETE', path: string, body: unknown): Promise<T> =>
  call(path, { method, headers: { 'content-type': 'application/json', 'x-nakama-ui': '1' }, body: JSON.stringify(body) });

export const getNotebook = (signal?: AbortSignal): Promise<NotebookTree> => call('/api/notebook', { signal });
export const getNotebookFile = (path: string, signal?: AbortSignal): Promise<NotebookFile> =>
  call(`/api/notebook/file?path=${encodeURIComponent(path)}`, { signal });

/** Create or replace a file as the owner (the voice never replaces). */
export const saveNotebookFile = (path: string, text: string, ext: NoteExt = 'md'): Promise<{ written: string }> =>
  write('PUT', '/api/notebook/file', ext === 'md' ? { path, text } : { path, text, ext });
/** A real delete: the file is removed from this computer. */
export const deleteNotebookFile = (path: string): Promise<{ deleted: string }> => write('DELETE', '/api/notebook/file', { path });
export const deleteNotebookFolder = (path: string): Promise<{ deleted: string; files: number }> => write('DELETE', '/api/notebook/folder', { path });
export const setActiveNote = (path: string | null): Promise<{ active: string | null }> => write('POST', '/api/notebook/active', { path });
export const setAskBeforeKeeping = (on: boolean): Promise<{ askBeforeKeeping: boolean }> => write('POST', '/api/notebook/ask', { on });
/** Opens the notebook's folder in the file manager; no path is sent. */
export const revealNotebook = (): Promise<{ ok: true }> => write('POST', '/api/notebook/reveal', {});
export const dismissReminder =(path: string): Promise<{ dismissed: string }> => write('POST', '/api/notebook/reminder/dismiss', { path });
