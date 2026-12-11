/**
 * The knowledge root's client (KR2 on the daemon's routes, `server/routes/knowledge.ts`): where the companion's second
 * brain lives, a path change (move | copy | fresh; the daemon never deletes the old folder), and Reveal, which sends no
 * path: the daemon opens the folder it already holds, re-validated.
 */
import { daemonHttpUrl } from '../lib/daemon.ts';
import type { KnowledgeStatus } from '@nakama/contracts/memory';
import type { ChangeMode } from '@nakama/contracts/memory';
import type { RootFlag, RootRefusal } from '@nakama/contracts/memory';

export type { ChangeMode, RootFlag, RootRefusal };

/** `GET /api/knowledge`: the session's root and status, its notes and their size, and the default folder. */
export interface KnowledgeView extends KnowledgeStatus {
  notes: number;
  bytes: number;
  defaultRoot: string;
}

export interface KnowledgeChanged {
  ok: true;
  mode: ChangeMode;
  root: string;
  copied: number;
  flags: RootFlag[];
}

/** The daemon refused the folder: its plain reason, and (a non-empty folder) the sub-folder it offers instead. */
export class KnowledgeRefusal extends Error {
  constructor(message: string, readonly code?: RootRefusal | string, readonly suggest?: string) {
    super(message);
    this.name = 'KnowledgeRefusal';
  }
}

async function readJson<T>(res: Response, what: string): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let body: { message?: string; code?: string; suggest?: string } = {};
  try {
    body = (await res.json()) as typeof body;
  } catch {
    /* keep the status */
  }
  throw new KnowledgeRefusal(body.message ?? `${what} ${res.status}`, body.code, body.suggest);
}

export async function getKnowledge(signal?: AbortSignal): Promise<KnowledgeView> {
  return readJson(await fetch(daemonHttpUrl('/api/knowledge'), { signal }), 'knowledge');
}

/** Move, copy or start fresh in another folder (null = the default `<Documents>/Nakama`). */
export async function changeKnowledgeRoot(path: string | null, mode: ChangeMode): Promise<KnowledgeChanged> {
  const res = await fetch(daemonHttpUrl('/api/knowledge/root'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, mode }),
  });
  return readJson(res, 'knowledge root');
}

/** Open the companion's folder in the file manager. No path is sent: the daemon opens the root it holds. */
export async function revealKnowledge(): Promise<void> {
  await readJson(await fetch(daemonHttpUrl('/api/knowledge/reveal'), { method: 'POST' }), 'reveal');
}
