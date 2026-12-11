/**
 * The Memory section's client (the daemon's `server/routes/record.ts`): reads of what was SAVED in the memory file.
 * Every id sent is one of Nakama's own numbers, taken from an earlier answer. What comes back is saved text: the page
 * draws it as text and never builds markup or a link from it.
 */
import { daemonHttpUrl } from '../lib/daemon.ts';
import { RECORD_VIEWERS_PAGE, viewerRolePath, type RecordLine, type RecordLineKind, type RecordPage, type RecordSession, type RecordStatus, type RecordViewer, type ViewerRole, type ViewerRoleAnswer } from '@nakama/contracts/memory';

import type { ViewerPlatform } from '@nakama/contracts/chatRecord';

export type { ViewerPlatform };
export type { RecordLine, RecordLineKind, RecordPage, RecordSession, RecordStatus, RecordViewer, ViewerRole, ViewerRoleAnswer };

/** The stream number that reads the lines said outside any stream (the route's `NO_SESSION`). */
export const NO_STREAM = 0;

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), { signal });
  if (!res.ok) throw new Error(`memory ${res.status}`);
  return (await res.json()) as T;
}

/** Query text from numbers and flags only; the one free-text value (a name to find) is encoded. */
function query(parts: Record<string, number | string | boolean | undefined>): string {
  const out = Object.entries(parts).flatMap(([k, v]) => (v === undefined || v === false || v === '' ? [] : [`${k}=${v === true ? 1 : encodeURIComponent(String(v))}`]));
  return out.length ? `?${out.join('&')}` : '';
}

export const getRecordStatus = (signal?: AbortSignal): Promise<RecordStatus> => get('/api/record/status', signal);

export const getRecordSessions = (before?: number, signal?: AbortSignal): Promise<RecordPage<RecordSession>> =>
  get(`/api/record/sessions${query({ before })}`, signal);

export const getSessionLines = (id: number, opts: { after?: number; detail?: boolean } = {}, signal?: AbortSignal): Promise<RecordPage<RecordLine>> =>
  get(`/api/record/sessions/${Math.floor(id)}/lines${query(opts)}`, signal);

/** The Viewers list's page: fifty at a time (`@nakama/contracts/memory`). */
export const VIEWERS_PAGE = RECORD_VIEWERS_PAGE;

/** One page of viewers, most recently seen first. `platform` keeps one platform's viewers (one name, one
 *  row); `q` finds by name in the WHOLE store (of that platform); `limit` is the page's size. */
export const getRecordViewers = (opts: { platform?: ViewerPlatform; before?: number; q?: string; limit?: number } = {}, signal?: AbortSignal): Promise<RecordPage<RecordViewer>> =>
  get(`/api/record/viewers${query(opts)}`, signal);

export const getViewerLines = (id: number, opts: { before?: number; detail?: boolean } = {}, signal?: AbortSignal): Promise<RecordPage<RecordLine>> =>
  get(`/api/record/viewers/${Math.floor(id)}/lines${query(opts)}`, signal);

/** The daemon refused (a move with a file already there, say): its plain reason. */
async function send<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (res.ok) return (await res.json()) as T;
  let message = `memory ${res.status}`;
  try { message = ((await res.json()) as { message?: string }).message ?? message; } catch { /* keep the status */ }
  throw new Error(message);
}

/** Turn the saving of what is said off or on. Hide marks are kept either way. */
export const setRecordSaving = (on: boolean): Promise<{ saving: boolean }> =>
  send('/api/record/saving', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) });

/** The streamer's hand: make a viewer a moderator, or a moderator a viewer again. The
 *  answer is the role the file now holds; a refusal throws the daemon's plain reason. */
export const setViewerRole = (id: number, role: ViewerRole): Promise<ViewerRoleAnswer> =>
  send(viewerRolePath(Math.floor(id)), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role }) });

/** Move the memory file to Nakama's private folder. No path is sent: the daemon knows the one target. */
export const moveRecordToPrivate = (): Promise<{ ok: true; path: string }> => send('/api/record/move', { method: 'POST' });

/** Write one stream's transcript page (made again from the saved rows each time). No path is sent: the daemon's rule names the file. */
export const writeStreamPage = (id: number): Promise<{ ok: true; path: string; lines: number }> =>
  send(`/api/record/sessions/${Math.floor(id)}/page`, { method: 'POST' });

export const getRecordSince = (after: number, detail = false, signal?: AbortSignal): Promise<RecordPage<RecordLine>> =>
  get(`/api/record/since${query({ after, detail })}`, signal);
