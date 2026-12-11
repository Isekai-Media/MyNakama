/**
 * Where the gate's log lines go, so `index.ts` wires this and holds no logic.
 *
 * The bus gets only a shell-signed request, refused or not. `/ws` additionally requires an explicit moderation
 * opt-in before forwarding targets; the OBS overlay's default connection does not receive them.
 *
 * The general log keeps every shell-signed request in full. Unproven attempts collapse per window,
 * since that log writes synchronously. The gate still calls `write` for every attempt.
 *
 * The audit records requests with valid unspent shell proofs, not human gestures, in a rotating file of its own.
 * Nothing unsigned can write there. It has to be separate: request logging
 * writes to the general log on every route, so a flood past this sink can still rotate a real ban out of that
 * one. Bounding the general log is the request logger's own concern, not this file's.
 */
import { join } from 'node:path';
import type {
  ModerationActionEvent,
  ModerationLogEntry,
  ModerationLogSummary,
  ModerationRefusal,
} from '../../stream/chat/moderationLog.js';
import { logDir, RotatingLogFile } from '../../core/logFile.js';

export const MODERATION_LOG_WINDOW_MS = 60_000;
export const MODERATION_AUDIT_DIR_NAME = 'moderation';
/** One file's cap. A day that passes it starts another part, which counts as another file. */
export const MODERATION_AUDIT_MAX_BYTES = 1024 * 1024;
/**
 * One file per local day with a signed request, and the last 365 files are kept. The worst case is bounded at 365 MiB
 * (365 files at the cap); the boot probe may create an empty daily file even without a request.
 */
export const MODERATION_AUDIT_MAX_FILES = 365;
/** A rotating action or platform can't grow past this: new keys get no line, and are still counted. */
const MAX_KEYS_PER_WINDOW = 256;
const FULL_LINES_PER_KEY = 1;
/** Someone held a proof's shape, which a missing proof doesn't show: keep a few more of these. */
const FULL_LINES_PER_FORGED_KEY = 3;
const FORGED_REASONS: ReadonlySet<ModerationRefusal | undefined> = new Set<ModerationRefusal>(['bad_signature', 'expired', 'replayed']);

interface ModerationLogSinkDeps {
  logger: { info(fields: object, message: string): void; warn?(fields: object, message: string): void };
  bus: { publish(event: ModerationActionEvent): void };
  audit: Pick<RotatingLogFile, 'write'> & Partial<Pick<RotatingLogFile, 'isDisabled'>>;
}

interface ModerationLogSink {
  write(entry: ModerationLogEntry): void;
  /** Unproven attempts since the daemon started, so the desk can show a count the disk doesn't hold. */
  unprovenAttempts(): number;
  /** Sticky until restart; a fresh desk reads this through the status route. */
  auditDown(): boolean;
}

/** The audit's own file: `<logs>/moderation`, which the general log's rotation doesn't touch. */
export function createModerationAuditFile(env: NodeJS.ProcessEnv = process.env): RotatingLogFile {
  return new RotatingLogFile({
    dir: join(logDir(env), MODERATION_AUDIT_DIR_NAME),
    maxBytes: MODERATION_AUDIT_MAX_BYTES,
    maxFiles: MODERATION_AUDIT_MAX_FILES,
  });
}

export function createModerationLogSink({ logger, bus, audit }: ModerationLogSinkDeps): ModerationLogSink {
  let total = 0;
  let auditDown = false;
  const markAuditDown = (): void => {
    if (auditDown) return;
    auditDown = true;
    const fields = { type: 'moderation.audit_down' };
    const message = 'audit off: bans are not recorded';
    if (logger.warn) logger.warn(fields, message);
    else logger.info(fields, message);
  };
  // Probe the actual destination at boot; a failed first ban must not be the health check.
  try {
    audit.write('');
    if (audit.isDisabled?.()) markAuditDown();
  } catch { markAuditDown(); }
  let linesByKey = new Map<string, number>();
  let byReason = new Map<ModerationRefusal, ModerationLogSummary & { collapsed: number }>();
  let closing: ReturnType<typeof setTimeout> | null = null;

  const closeWindow = (): void => {
    closing = null;
    for (const { collapsed, ...summary } of byReason.values()) {
      if (collapsed > 0) logger.info({ moderationCollapsed: summary }, 'moderation attempts collapsed');
    }
    linesByKey = new Map();
    byReason = new Map();
  };

  /** True when this attempt still gets its own line in this window. */
  const takesLine = (entry: ModerationLogEntry): boolean => {
    const key = JSON.stringify([entry.reason, entry.platform, entry.action]);
    const lines = linesByKey.get(key);
    if (lines === undefined && linesByKey.size >= MAX_KEYS_PER_WINDOW) return false;
    const allowed = FORGED_REASONS.has(entry.reason) ? FULL_LINES_PER_FORGED_KEY : FULL_LINES_PER_KEY;
    if ((lines ?? 0) >= allowed) return false;
    linesByKey.set(key, (lines ?? 0) + 1);
    return true;
  };

  const writeUnproven = (entry: ModerationLogEntry): void => {
    total += 1;
    if (!closing) {
      closing = setTimeout(closeWindow, MODERATION_LOG_WINDOW_MS);
      closing.unref?.();
    }
    const reason = entry.reason ?? 'no_proof';
    const at = Date.now();
    const seen = byReason.get(reason) ?? { reason, count: 0, first: at, last: at, collapsed: 0 };
    seen.count += 1;
    seen.last = at;
    byReason.set(reason, seen);
    if (takesLine(entry)) logger.info({ moderation: entry }, 'moderation attempt');
    else seen.collapsed += 1;
  };

  return {
    write(entry) {
      if (entry.actor !== 'shell-signed') {
        writeUnproven(entry);
        return;
      }
      logger.info({ moderation: entry }, 'moderation attempt');
      bus.publish({ type: 'moderation.action', entry });
      try {
        audit.write(`${JSON.stringify(entry)}\n`);
        if (audit.isDisabled?.()) markAuditDown();
      } catch {
        markAuditDown();
      }
    },
    unprovenAttempts: () => total,
    auditDown: () => auditDown,
  };
}
