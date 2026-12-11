/**
 * The log sink (review B3, security's collapse ruling). The bus gets only a real click. The log keeps every
 * click in full; unproven attempts collapse per window to the first lines and a count, so a probing loop can't
 * block the daemon on writes or rotate real ban lines out of the audit trail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModerationLogEntry } from '../../stream/chat/moderationLog.js';
import { createModerationGate, signModeration } from './gate.js';
import { createModerationLogSink, MODERATION_LOG_WINDOW_MS } from './logSink.js';

function entry(over: Partial<ModerationLogEntry> = {}): ModerationLogEntry {
  return {
    at: 1,
    outcome: 'refused',
    reason: 'no_proof',
    result: 'refused-gate',
    actor: 'unproven',
    action: 'ban',
    platform: 'twitch',
    targetId: '1',
    targetName: 'placeholder',
    ...over,
  };
}

const CLICK: Partial<ModerationLogEntry> = { actor: 'shell-signed', outcome: 'executed', reason: undefined, result: 'queued' };

function rig() {
  const logger = { info: vi.fn() };
  const bus = { publish: vi.fn() };
  const audit = { write: vi.fn() };
  const sink = createModerationLogSink({ logger, bus, audit });
  expect(audit.write.mock.calls).toEqual([['']]);
  audit.write.mockClear(); // The one boot probe is not an action audit line.
  const attempts = () => logger.info.mock.calls.filter((c) => c[1] === 'moderation attempt');
  const summaries = () => logger.info.mock.calls.filter((c) => c[1] === 'moderation attempts collapsed').map((c) => c[0].moderationCollapsed);
  const auditLines = () => audit.write.mock.calls.map((c) => JSON.parse(c[0] as string) as ModerationLogEntry);
  return { logger, bus, audit, sink, attempts, summaries, auditLines };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('the bus', () => {
  it.each([
    ['executed', CLICK],
    ['failed', { actor: 'shell-signed', outcome: 'failed', reason: 'failed', result: 'failed' }],
    ['rate limited', { actor: 'shell-signed', reason: 'rate_limited' }],
    ['not confirmed', { actor: 'shell-signed', reason: 'not_confirmed' }],
    ['no target', { actor: 'shell-signed', reason: 'bad_request', result: 'no-target' }],
  ] as Array<[string, Partial<ModerationLogEntry>]>)('a click that ended %s is published', (_name, over) => {
    const { bus, sink } = rig();
    const line = entry(over);
    sink.write(line);
    expect(bus.publish).toHaveBeenCalledTimes(1);
    expect(bus.publish).toHaveBeenCalledWith({ type: 'moderation.action', entry: line });
  });

  it.each(['no_proof', 'bad_signature', 'expired', 'replayed', 'moderation_off'] as const)(
    'an unproven attempt (%s) is never published',
    (reason) => {
      const { bus, sink } = rig();
      sink.write(entry({ reason }));
      expect(bus.publish).not.toHaveBeenCalled();
    },
  );

  it('a collapse summary is never published', () => {
    const { bus, sink } = rig();
    for (let i = 0; i < 5; i++) sink.write(entry());
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    expect(bus.publish).not.toHaveBeenCalled();
  });
});

describe('condition 1: only unproven lines collapse', () => {
  it('ten clicks, five refused and five executed, are ten full lines', () => {
    const { attempts, sink, summaries } = rig();
    for (let i = 0; i < 5; i++) sink.write(entry({ actor: 'shell-signed', reason: 'rate_limited' }));
    for (let i = 0; i < 5; i++) sink.write(entry(CLICK));
    expect(attempts()).toHaveLength(10);
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    expect(summaries()).toEqual([]);
  });

  it('a click in the middle of a flood still gets its line', () => {
    const { attempts, sink } = rig();
    for (let i = 0; i < 50; i++) sink.write(entry());
    sink.write(entry({ ...CLICK, targetName: 'realban' }));
    for (let i = 0; i < 50; i++) sink.write(entry());
    expect(attempts().map((c) => c[0].moderation.targetName)).toContain('realban');
    expect(attempts()).toHaveLength(2);
  });
});

describe('condition 2: the first line per key per window, then a count', () => {
  it('25 alike are one full line, then one summary at the window close', () => {
    const { attempts, sink, summaries } = rig();
    vi.setSystemTime(1_000);
    for (let i = 0; i < 25; i++) {
      sink.write(entry());
      vi.advanceTimersByTime(10);
    }
    expect(attempts()).toHaveLength(1);
    expect(summaries()).toEqual([]);
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    expect(summaries()).toEqual([{ reason: 'no_proof', count: 25, first: 1_000, last: 1_240 }]);
  });

  it('a line for the same reason on another platform or action is its own key', () => {
    const { attempts, sink } = rig();
    sink.write(entry());
    sink.write(entry({ platform: 'kick' }));
    sink.write(entry({ action: 'timeout' }));
    sink.write(entry());
    expect(attempts()).toHaveLength(3);
  });

  it('another reason on the same platform and action is its own key', () => {
    const { attempts, sink } = rig();
    sink.write(entry());
    sink.write(entry({ reason: 'moderation_off' }));
    expect(attempts()).toHaveLength(2);
  });

  it('a loop that never pauses still gets its summary when the window closes', () => {
    const { sink, summaries } = rig();
    for (let i = 0; i < 18; i++) {
      sink.write(entry());
      vi.advanceTimersByTime(10_000);
    }
    expect(summaries().length).toBeGreaterThanOrEqual(2);
    expect(summaries()[0]?.count).toBe(6);
  });

  it('nothing collapsed means no summary', () => {
    const { attempts, sink, summaries } = rig();
    sink.write(entry());
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    expect(attempts()).toHaveLength(1);
    expect(summaries()).toEqual([]);
  });

  it('one summary per reason, however many keys', () => {
    const { sink, summaries } = rig();
    for (const action of ['a', 'b', 'c']) for (let i = 0; i < 3; i++) sink.write(entry({ action }));
    sink.write(entry({ reason: 'moderation_off' }));
    sink.write(entry({ reason: 'moderation_off' }));
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    expect(summaries().map((s) => [s.reason, s.count])).toEqual([['no_proof', 9], ['moderation_off', 2]]);
  });

  it('a new window starts clean', () => {
    const { attempts, sink } = rig();
    sink.write(entry());
    sink.write(entry());
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    sink.write(entry());
    expect(attempts()).toHaveLength(2);
  });

  it('rotating the action cannot evade the bound: 256 keys a window, and the rest are still counted', () => {
    const { attempts, sink, summaries } = rig();
    for (let i = 0; i < 2_000; i++) sink.write(entry({ action: `rotate-${i}` }));
    expect(attempts()).toHaveLength(256);
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    expect(summaries()[0]).toMatchObject({ reason: 'no_proof', count: 2_000 });
  });

  it('a key already seen keeps its line count for the whole window once the table is full', () => {
    const { attempts, sink } = rig();
    for (let i = 0; i < 256; i++) sink.write(entry({ action: `rotate-${i}`, reason: 'bad_signature' }));
    for (let i = 0; i < 10; i++) sink.write(entry({ action: 'rotate-0', reason: 'bad_signature' }));
    expect(attempts()).toHaveLength(258);
  });
});

describe('condition 3: a forged-looking attempt is not noise', () => {
  it.each(['bad_signature', 'expired', 'replayed'] as const)('%s keeps its first 3 in full, then collapses', (reason) => {
    const { attempts, sink, summaries } = rig();
    for (let i = 0; i < 10; i++) sink.write(entry({ reason }));
    expect(attempts()).toHaveLength(3);
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    expect(summaries()[0]).toMatchObject({ reason, count: 10 });
  });

  it.each(['no_proof', 'moderation_off'] as const)('%s keeps only its first', (reason) => {
    const { attempts, sink } = rig();
    for (let i = 0; i < 10; i++) sink.write(entry({ reason }));
    expect(attempts()).toHaveLength(1);
  });
});

describe('condition 4: the memory keeps the count', () => {
  it('counts every unproven attempt across windows, and no click', () => {
    const { sink } = rig();
    for (let i = 0; i < 7; i++) sink.write(entry());
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    for (let i = 0; i < 3; i++) sink.write(entry());
    sink.write(entry(CLICK));
    expect(sink.unprovenAttempts()).toBe(10);
  });
});

describe('the audit file', () => {
  it('every click gets one JSON line, refused or not, and never collapses', () => {
    const { audit, sink, auditLines } = rig();
    for (let i = 0; i < 5; i++) sink.write(entry({ actor: 'shell-signed', reason: 'rate_limited' }));
    for (let i = 0; i < 5; i++) sink.write(entry(CLICK));
    expect(auditLines()).toHaveLength(10);
    expect(audit.write.mock.calls.every((c) => /^[^\n]+\n$/.test(c[0] as string))).toBe(true);
  });

  it('it holds exactly the entry', () => {
    const { sink, auditLines } = rig();
    const line = entry(CLICK);
    sink.write(line);
    expect(auditLines()).toEqual([JSON.parse(JSON.stringify(line))]);
  });

  it.each(['no_proof', 'bad_signature', 'expired', 'replayed', 'moderation_off'] as const)('an unproven attempt (%s) never reaches it', (reason) => {
    const { audit, sink } = rig();
    for (let i = 0; i < 5; i++) sink.write(entry({ reason }));
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    expect(audit.write).not.toHaveBeenCalled();
  });
});

describe('through the real gate', () => {
  it("a real ban's line survives 500 unsigned probes, and the log stays short", async () => {
    const { attempts, logger, bus, sink, summaries } = rig();
    const secret = new Uint8Array(32).fill(7);
    const gate = createModerationGate({ secret, now: () => 1_800_000_000_000, execute: async () => ({ ok: true }), log: sink.write });
    const request = { action: 'ban', platform: 'twitch', targetId: '1', targetName: 'realban', confirmed: true };
    await gate.handle({ request, proof: signModeration(secret, request, { nonce: 'n', expiresAt: 1_800_000_005_000 }) });
    for (let i = 0; i < 500; i++) await gate.handle({ request: { ...request, targetName: 'probe' } });
    vi.advanceTimersByTime(MODERATION_LOG_WINDOW_MS);
    expect(logger.info.mock.calls.length).toBeLessThanOrEqual(3);
    expect(attempts().some((c) => c[0].moderation.actor === 'shell-signed' && c[0].moderation.targetName === 'realban')).toBe(true);
    expect(summaries()[0]).toMatchObject({ reason: 'no_proof', count: 500 });
    expect(bus.publish).toHaveBeenCalledTimes(1);
  });
});
