/**
 * The moderation gate: the only way to a moderation action, and it opens only on a one-shot proof that
 * the desk shell signed for this exact request. Contract and threat model: `../moderationGate.test.ts`.
 *
 * The local-control guard can't do this job: any local process with no Origin passes it. No secret means
 * moderation is off. The target is what the signed request says: the gate reads no chat store, because
 * `POST /api/chat/test` can plant a row without any proof.
 *
 * This file keeps the order of the checks, the rate limit and the log line. The proof is in `proof.ts`,
 * and every per-action rule is in `actions.ts`.
 */
import type {
  ModerationLogEntry,
  ModerationRefused,
  ModerationResult,
} from '../../stream/chat/moderationLog.js';
import { sanitizeChatInput } from '../../stream/chat/promptGuard.js';
import { logger } from '../../core/logger.js';
import { loggableMessageId, platformLink, toCommand, type ExecuteResult, type ModerationCommand } from './actions.js';
import { asFields, createProofSpender, type Fields } from './proof.js';

export { signModeration } from './proof.js';
export type { ModerationLogEntry } from '../../stream/chat/moderationLog.js';

const MIN_SECRET_BYTES = 32;
const DEFAULT_MAX_PER_MINUTE = 5;
const RATE_WINDOW_MS = 60_000;
const MAX_LOGGED_FIELD_CHARS = 100;

export type GateAnswer = { ok: true } | ModerationRefused;

interface ModerationGateDeps {
  /** From `takeModerationSecret`. Absent or too short: moderation is off. */
  secret: Uint8Array | undefined;
  now?: () => number;
  execute: (command: ModerationCommand) => Promise<ExecuteResult>;
  log: (entry: ModerationLogEntry) => void;
  maxPerMinute?: number;
  auditDown?: () => boolean;
}

export interface ModerationGate {
  handle(call: { request?: unknown; proof?: unknown }): Promise<GateAnswer>;
  status(): { enabled: boolean; auditDown: boolean };
}

/** For the log only. It rewrites text, so nothing that runs ever uses it. */
function sanitized(value: unknown): string {
  if (typeof value !== 'string') return '';
  return sanitizeChatInput(value, undefined, { name: true }).slice(0, MAX_LOGGED_FIELD_CHARS);
}

/** What an answer is worth, in the contract's words. Shared by the log and the route. */
export function moderationResult(answer: GateAnswer, request: unknown): ModerationResult {
  if (answer.ok) return 'queued';
  if (answer.result === 'no-target') return 'no-target';
  if (answer.reason === 'failed') return 'failed';
  if (answer.reason === 'moderation_off') return 'unavailable';
  const fields = asFields(request);
  if (answer.reason === 'action_not_allowed' && platformLink(fields.action, fields.platform)) return 'unavailable';
  return 'refused-gate';
}

export function createModerationGate(deps: ModerationGateDeps): ModerationGate {
  const now = deps.now ?? Date.now;
  const maxPerMinute = deps.maxPerMinute ?? DEFAULT_MAX_PER_MINUTE;
  const secret = deps.secret && deps.secret.length >= MIN_SECRET_BYTES ? deps.secret : undefined;
  const spendProof = createProofSpender(now);
  let sentAt: number[] = [];

  const write = (entry: ModerationLogEntry): void => {
    try {
      deps.log(entry);
    } catch (err) {
      logger.warn({ err }, 'moderation log sink threw');
    }
  };

  const record = (
    request: Fields,
    answer: GateAnswer,
    outcome: ModerationLogEntry['outcome'],
    actor: ModerationLogEntry['actor'],
  ): GateAnswer => {
    const messageId = loggableMessageId(request);
    write({
      at: now(),
      outcome,
      ...(answer.ok ? {} : { reason: answer.reason }),
      result: moderationResult(answer, request),
      actor,
      action: sanitized(request.action),
      platform: sanitized(request.platform),
      targetId: sanitized(request.targetId),
      targetName: sanitized(request.targetName),
      ...(typeof request.durationSec === 'number' ? { durationSec: request.durationSec } : {}),
      ...(messageId ? { messageId } : {}),
    });
    return answer;
  };

  const spendRate = (): boolean => {
    const at = now();
    sentAt = sentAt.filter((t) => at - t < RATE_WINDOW_MS);
    if (sentAt.length >= maxPerMinute) return false;
    sentAt.push(at);
    return true;
  };

  return {
    status: () => ({ enabled: !!secret, auditDown: deps.auditDown?.() ?? false }),
    async handle({ request: rawRequest, proof }) {
      const request = asFields(rawRequest);
      if (!secret) return record(request, { ok: false, reason: 'moderation_off' }, 'refused', 'unproven');

      const refusal = spendProof(secret, request, proof);
      if (refusal) return record(request, { ok: false, reason: refusal }, 'refused', 'unproven');

      const command = toCommand(request);
      if ('ok' in command) return record(request, command, 'refused', 'shell-signed');
      if (!spendRate()) return record(request, { ok: false, reason: 'rate_limited' }, 'refused', 'shell-signed');

      let sent: ExecuteResult;
      try {
        sent = await deps.execute(command);
      } catch (err) {
        logger.warn({ err, action: command.action, platform: command.platform }, 'moderation action threw');
        sent = { ok: false };
      }
      if (sent.ok) return record(request, { ok: true }, 'executed', 'shell-signed');
      if (sent.noTarget) return record(request, { ok: false, reason: 'bad_request', result: 'no-target' }, 'refused', 'shell-signed');
      return record(request, { ok: false, reason: 'failed' }, 'failed', 'shell-signed');
    },
  };
}
