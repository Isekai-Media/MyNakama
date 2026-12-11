/**
 * The moderation log's vocabulary, types only: both `events.ts` unions name it, so the daemon's event
 * types and the ui's type graph never reach the gate, its crypto or the logger.
 */

import type { ModerationRefusal } from '@nakama/contracts/chat';
export type { ModerationActionEvent, ModerationLogEntry, ModerationRefusal, ModerationResult } from '@nakama/contracts/chat';

export interface ModerationRefused {
  ok: false;
  reason: ModerationRefusal;
  result?: 'no-target';
}

/** What an entry's window collapsed to, for one reason: unproven attempts only. */
export interface ModerationLogSummary {
  reason: ModerationRefusal;
  count: number;
  first: number;
  last: number;
}

