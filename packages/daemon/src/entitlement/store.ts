/**
 * Persistence for the local-first ENTITLEMENT (s-entitlement-gate). Stores the tier + Pro-trial
 * state in `<dataDir>/entitlement.json` (atomic writes) so a started trial survives restarts.
 * Hands out an Entitlement bound to the live state and persists any mutation.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '../core/atomicWrite.js';
import { Entitlement, defaultEntitlementState, type EntitlementState } from './entitlement.js';

export class EntitlementStore {
  private state: EntitlementState;

  constructor(
    private readonly file: string,
    initial: EntitlementState,
  ) {
    this.state = initial;
  }

  /** Load `<dataDir>/entitlement.json` (first run → default free tier). */
  static async load(dataDir: string): Promise<EntitlementStore> {
    const file = join(dataDir, 'entitlement.json');
    let state = defaultEntitlementState();
    try {
      const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<EntitlementState>;
      state = { ...state, ...raw };
    } catch {
      /* first run / unreadable → default */
    }
    return new EntitlementStore(file, state);
  }

  /** An Entitlement bound to the live state (read-only use, e.g. gating). */
  entitlement(now?: () => number): Entitlement {
    return new Entitlement(this.state, now);
  }

  /** Mutate through an Entitlement, then persist atomically. Returns the fn's result. */
  async mutate<T>(fn: (e: Entitlement) => T): Promise<T> {
    const e = new Entitlement(this.state);
    const result = fn(e);
    this.state = e.toJSON();
    await atomicWriteFile(this.file, JSON.stringify(this.state, null, 2));
    return result;
  }

  /** UI-friendly snapshot of the current entitlement. */
  snapshot(): ReturnType<Entitlement['snapshot']> {
    return this.entitlement().snapshot();
  }
}
