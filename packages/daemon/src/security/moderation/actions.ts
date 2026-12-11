/**
 * The closed set of moderation actions: one table, one row per (platform, action). A row holds the fixed
 * Streamer.bot name, its targets and its rules, so a new pair is one entry. Nothing from a request ever
 * forms a name. This is also the only code that calls `doActionAwait` for moderation.
 *
 * What runs is what was signed: a command carries the exact signed strings, and a value is checked against
 * its shape as it stands, never a cleaned copy. A cleaned copy of a lookalike is somebody else's login.
 *
 * Streamer.bot's `ok` means the action was queued, not that the platform acted (`client.ts`).
 */
import type { ModerationRefused } from '../../stream/chat/moderationLog.js';

import { TIMEOUT_DURATIONS_SEC } from '../../stream/chat/types.js';
import type { Fields } from './proof.js';
import { type ActionRow, MESSAGE, MODERATION_ACTIONS, type ModerationAction, type ModerationPlatform } from '@nakama/contracts/security';
export { MODERATION_ACTIONS, type ModerationAction, type ModerationPlatform } from '@nakama/contracts/security';

export { TIMEOUT_DURATIONS_SEC } from '../../stream/chat/types.js';

const YOUTUBE_DELETE_LINK = 'https://support.google.com/youtube/answer/9826490';

/** Each pair's fixed name, read from the table. */
export const MODERATION_ACTION_NAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.fromEntries(
  Object.entries(MODERATION_ACTIONS).map(([platform, rows]) => [
    platform,
    Object.fromEntries(Object.entries(rows).map(([action, row]) => [action, row.name])),
  ]),
);

/** What the gate hands on: the exact signed strings this action uses. Never a reason or message text. */
export interface ModerationCommand {
  action: ModerationAction;
  platform: ModerationPlatform;
  targetId: string;
  targetName: string;
  durationSec?: number;
  messageId?: string;
  broadcastId?: string;
}

export interface ExecuteResult {
  ok: boolean;
  /** The target can't be used: nothing was sent. */
  noTarget?: boolean;
}

function isPlatform(value: unknown): value is ModerationPlatform {
  return typeof value === 'string' && Object.hasOwn(MODERATION_ACTIONS, value);
}

function isActionOn(platform: ModerationPlatform, value: unknown): value is ModerationAction {
  return typeof value === 'string' && Object.hasOwn(MODERATION_ACTIONS[platform], value);
}

/** The row for this pair, or undefined when it isn't in the set. Own keys only. */
function rowFor(platform: ModerationPlatform, action: ModerationAction): ActionRow | undefined {
  const rows: Readonly<Partial<Record<ModerationAction, ActionRow>>> = MODERATION_ACTIONS[platform];
  return rows[action];
}

/** The fixed name for this pair, or undefined when it isn't in the set. */
export function moderationActionName(action: unknown, platform: unknown): string | undefined {
  if (!isPlatform(platform) || !isActionOn(platform, action)) return undefined;
  return rowFor(platform, action)?.name;
}

/** The platform's own page, for a real action the platform has no route for here. */
export function platformLink(action: unknown, platform: unknown): string | undefined {
  return action === 'delete-message' && platform === 'youtube' ? YOUTUBE_DELETE_LINK : undefined;
}

function isListedDuration(value: unknown): value is number {
  return typeof value === 'number' && TIMEOUT_DURATIONS_SEC.includes(value);
}

/** A non-string is empty, never a coerced string. */
function exact(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The command this signed request asks for, or the refusal. Only the fields its row uses are carried. */
export function toCommand(request: Fields): ModerationCommand | ModerationRefused {
  const { action, platform } = request;
  if (!isPlatform(platform) || !isActionOn(platform, action)) return { ok: false, reason: 'action_not_allowed' };
  const row = rowFor(platform, action);
  if (!row) return { ok: false, reason: 'action_not_allowed' };

  const command: ModerationCommand = {
    action,
    platform,
    targetId: exact(request.targetId),
    targetName: exact(request.targetName),
  };
  if (row.timed) {
    if (!isListedDuration(request.durationSec)) return { ok: false, reason: 'bad_request' };
    command.durationSec = request.durationSec;
  }
  for (const { field } of row.targets) command[field] = exact(request[field]);
  if (row.targets.some(({ field, shape }) => !shape.test(command[field] ?? ''))) return { ok: false, reason: 'bad_request', result: 'no-target' };
  if (row.confirmed && request.confirmed !== true) return { ok: false, reason: 'not_confirmed' };
  return command;
}

/** For the log: a delete's message id, only when it has its exact shape. */
export function loggableMessageId(request: Fields): string | undefined {
  const { action, platform, messageId } = request;
  if (!isPlatform(platform) || !isActionOn(platform, action)) return undefined;
  const carriesId = rowFor(platform, action)?.targets.includes(MESSAGE);
  return carriesId && typeof messageId === 'string' && MESSAGE.shape.test(messageId) ? messageId : undefined;
}

/** The args for one command, or null when a value doesn't have its exact shape: the last check before Streamer.bot. */
function actionArgs(row: ActionRow, command: ModerationCommand): Record<string, unknown> | null {
  const args: Record<string, unknown> = {};
  for (const { field, arg, shape } of row.targets) {
    const value = command[field];
    if (value === undefined || !shape.test(value)) return null;
    args[arg] = value;
  }
  if (row.timed) {
    if (!isListedDuration(command.durationSec)) return null;
    args.durationSec = command.durationSec;
  }
  return args;
}

/** The gate's `execute`: the fixed name, and args of a known shape. A bad shape sends nothing. */
export function createModerationExecutor(sb: {
  doActionAwait(name: string, args: Record<string, unknown>): Promise<{ ok: boolean }>;
}): (command: ModerationCommand) => Promise<ExecuteResult> {
  return async (command) => {
    const row = isPlatform(command.platform) && isActionOn(command.platform, command.action) ? rowFor(command.platform, command.action) : undefined;
    const args = row ? actionArgs(row, command) : null;
    if (!row || !args) return { ok: false, noTarget: true };
    const result = await sb.doActionAwait(row.name, args);
    return { ok: result.ok };
  };
}
