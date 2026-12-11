/**
 * THE PENDING STORE: where a change waits for its confirmations. It lives in memory only, so a daemon restart drops
 * anything pending. The gate (`gate.ts`) is its one user, with two stores of the one shape:
 *
 * - a folder rename or delete (`PendingFolderOp`), applied only when BOTH halves name the same id:
 *   `spoken` (the streamer's yes, the Brain's `notes_confirm` row) and `popup` (the app's Yes). Neither alone is enough.
 * - promise 3 (`theYes.ts`): a note's delete (`PendingNoteOp`), applied only on the streamer's next spoken yes.
 *
 * One pending change per target: a second request for the same folder or note replaces the first (its id then
 * refuses). A change runs out its store's time after it was parked; an expired id refuses, and is dropped.
 */
import { randomBytes } from 'node:crypto';
import { FOLDER_OP_TTL_MS, type PendingFolderOp } from '@nakama/contracts/secondBrain';

export type ConfirmHalf = 'spoken' | 'popup';

/** An id is eight hex characters: short enough for the Brain to say in its row, never guessable from the folder. */
export const PENDING_ID = /\b([0-9a-f]{8})\b/;
const newId = (): string => randomBytes(4).toString('hex');

/** What every held change carries: its id and its time. */
export interface Held { id: string; createdAt: number; expiresAt: number }
type ParkOf<T extends Held> = Omit<T, keyof Held>;

type Lookup<T extends Held = PendingFolderOp> = { ok: true; op: T } | { ok: false; why: 'no_such_pending' | 'expired' };

interface PendingDeps<T extends Held> {
  now?: () => number;
  id?: () => string;
  /** How long a change waits (default: a folder change's). */
  ttlMs?: number;
  /** Two changes of the same target: the newer replaces the older. */
  same?: (a: T, b: ParkOf<T>) => boolean;
}

export class PendingStore<T extends Held = PendingFolderOp> {
  private readonly ops = new Map<string, T>();

  constructor(private readonly deps: PendingDeps<T> = {}) {}

  private now(): number { return (this.deps.now ?? Date.now)(); }

  park(args: ParkOf<T>): T {
    const same = this.deps.same;
    if (same) for (const [id, op] of this.ops) if (same(op, args)) this.ops.delete(id);
    let id = (this.deps.id ?? newId)();
    while (this.ops.has(id)) id = newId();
    const at = this.now();
    const op = { ...args, id, createdAt: at, expiresAt: at + (this.deps.ttlMs ?? FOLDER_OP_TTL_MS) } as T;
    this.ops.set(id, op);
    return { ...op };
  }

  /** The change behind an id, if it is held and has not run out. An expired one is dropped here. */
  lookup(id: string): Lookup<T> {
    const op = this.ops.get(id);
    if (!op) return { ok: false, why: 'no_such_pending' };
    if (this.now() >= op.expiresAt) { this.ops.delete(id); return { ok: false, why: 'expired' }; }
    return { ok: true, op };
  }

  /** One half of a folder change given. Returns the change as it stands now (both halves true: it is ready to apply). */
  give(this: PendingStore<PendingFolderOp>, id: string, half: ConfirmHalf): Lookup<PendingFolderOp> {
    const found = this.lookup(id);
    if (!found.ok) return found;
    found.op[half] = true;
    return { ok: true, op: { ...found.op } };
  }

  drop(id: string): boolean { return this.ops.delete(id); }

  /** Every change still waiting, oldest first; expired ones are dropped. */
  list(): T[] {
    const now = this.now();
    for (const [id, op] of this.ops) if (now >= op.expiresAt) this.ops.delete(id);
    return [...this.ops.values()].sort((a, b) => a.createdAt - b.createdAt).map((op) => ({ ...op }));
  }

  /** Every change still waiting, taken out of the store: whatever settles them, none is settled twice. */
  take(): T[] {
    const all = this.list();
    this.ops.clear();
    return all;
  }
}
