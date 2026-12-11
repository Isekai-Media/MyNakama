/**
 * The second brain's client (round 2): the Notes tab's pillars and notes, and the folder changes that wait for two
 * confirmations. Every write sends `x-nakama-ui: 1` and a JSON body, as the daemon's routes require; nothing writes on
 * a GET. The spoken confirmation is never sent from here: it is the Brain's row, from the streamer's voice.
 */
import type { AboutNoteView, AboutWhich, GeneralView, LearnedView, LearnStarted, ConfirmResult, FolderOpRequest, IndexedNote, OpRefusal, OpResult, PendingFolderOp } from '@nakama/contracts/secondBrain';
import { daemonHttpUrl } from '../lib/daemon.ts';

export type { ConfirmResult, FolderOpRequest, IndexedNote, OpRefusal, OpResult, PendingFolderOp };

export interface NotesTreeView {
  pillars: Array<{ id: string; title: string; isDefault: boolean; notes: number; threads: Array<{ slug: string; title: string; notes: number }> }>;
}
export interface NoteRead { note: IndexedNote | null; body: string }

/** A refusal the daemon answered with: its reason travels with the error. */
export class SecondBrainError extends Error {
  constructor(readonly why: OpRefusal | string, readonly status: number) { super(why); }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (!res.ok) {
    let why = `second brain ${res.status}`;
    try { const b = (await res.json()) as { why?: string; error?: string }; why = b.why ?? b.error ?? why; } catch { /* keep the status */ }
    throw new SecondBrainError(why, res.status);
  }
  return (await res.json()) as T;
}

const post = <T>(path: string, body: unknown): Promise<T> =>
  call(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-nakama-ui': '1' }, body: JSON.stringify(body) });

export const getNotesTree = (signal?: AbortSignal): Promise<NotesTreeView> => call('/api/second-brain/tree', { signal });
/** The most notes one list reads (the daemon caps it there too). */
export const NOTES_LIST_MAX = 100;
export const getPillarNotes = (pillar: string, signal?: AbortSignal): Promise<{ notes: IndexedNote[] }> =>
  call(`/api/second-brain/notes?pillar=${encodeURIComponent(pillar)}&limit=${NOTES_LIST_MAX}`, { signal });
export const getNote = (path: string, signal?: AbortSignal): Promise<NoteRead> =>
  call(`/api/second-brain/note?path=${encodeURIComponent(path)}`, { signal });

export const getPending = (signal?: AbortSignal): Promise<{ pending: PendingFolderOp[] }> => call('/api/second-brain/pending', { signal });
/** Ask for a folder change: it only parks it; nothing changes until both confirmations. */
export const requestFolderChange = (req: FolderOpRequest): Promise<OpResult> => post('/api/second-brain/folder', req);
/** The pop-up's Yes: confirmation 2. */
export const confirmFolderChange = (id: string): Promise<ConfirmResult> => post(`/api/second-brain/pending/${encodeURIComponent(id)}/confirm`, {});
/** The pop-up's Cancel: the change is dropped. */
export const cancelFolderChange = (id: string): Promise<{ cancelled: string }> => post(`/api/second-brain/pending/${encodeURIComponent(id)}/cancel`, {});

// ── The Second brain tab: General (the locked core is read only: no call below writes it) ──
export type { AboutNoteView, AboutWhich, GeneralView };

export const getGeneral = (signal?: AbortSignal): Promise<GeneralView> => call('/api/second-brain/general', { signal });
/** The user's own edit of an About note's living text. */
export const editAbout = (which: AboutWhich, text: string): Promise<AboutNoteView> =>
  call(`/api/second-brain/about/${which}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-nakama-ui': '1' }, body: JSON.stringify({ text }) });
/** Clear what was learned: the note goes back to its fresh seed. */
export const clearAbout = (which: AboutWhich): Promise<AboutNoteView> =>
  call(`/api/second-brain/about/${which}`, { method: 'DELETE', headers: { 'x-nakama-ui': '1' } });
/** Open the notes folder in the file manager. No path is sent: the daemon opens the one it holds. */
export const revealSecondBrain = (): Promise<{ ok: true }> => post('/api/second-brain/reveal', {});

// ── The learning loop: the button, "what I learned", and Forget (only a note a learning pass wrote) ──
export type { LearnedItem, LearnedPass } from '@nakama/contracts/secondBrain';
export type { LearnedView, LearnStarted };

export const getLearned = (signal?: AbortSignal): Promise<LearnedView> => call('/api/second-brain/learned', { signal });
/** The button: a learning pass over everything since the last one. */
export const startLearning = (): Promise<LearnStarted> => post('/api/second-brain/learn', {});
/** Forget one note a learning pass wrote. */
export const forgetLearned = (path: string): Promise<OpResult> => post('/api/second-brain/learned/forget', { path });
