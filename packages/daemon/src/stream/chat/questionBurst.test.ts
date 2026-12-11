/**
 * Chat never drops, re-pinned for the brain topology: a burst of questions larger than the
 * chat seat's cap evicts some of them from the bus before any turn. Every question of the cycle is still reported
 * (`onQuestions` reads them); none is a Chat CLI turn since 2026-12-07 (the Chat CLI answers mentions
 * only). The cycle count is kept until a turn takes it. The real bus and the real chat reports; the clock is fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { INBOX_PER_SEAT_MAX } from '@nakama/contracts/brain';
import { CHAT_SEAT } from '@nakama/contracts/skillBook';
import { BrainBus } from '../../brain/bus.js';
import { CHAT_REPORT_EVERY_MS, CYCLE_KEY, ChatReports, type ReportedQuestion } from './chatReports.js';
import type { ChatEvent } from './types.js';

let n = 0;
const chat = (username: string, message: string): ChatEvent =>
  ({ id: `c-${++n}`, ts: Date.now(), platform: 'twitch', username, displayName: username, message, senderRole: 'viewer' });

function rig() {
  const bus = new BrainBus(Date.now, vi.fn());
  const joined = bus.join({ id: CHAT_SEAT, source: 'chat' });
  if (!joined.ok) throw new Error(joined.why);
  const handed: ReportedQuestion[] = [];
  const reports = new ChatReports({ seat: joined.seat, clean: (t) => t, mentioned: () => false, onQuestions: (qs) => { handed.push(...qs); } });
  return { bus, handed, reports };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T20:00:00')); n = 0; });
afterEach(() => { vi.useRealTimers(); });

describe('seen means delivered', () => {
  it('13 viewers ask before the first flush: every question of the cycle is reported, the one the cap evicted too', () => {
    const r = rig();
    const asked = Array.from({ length: INBOX_PER_SEAT_MAX + 1 }, (_, i) => chat(`viewer${i}`, `question number ${i}?`));
    for (const c of asked) r.reports.push(c);
    r.reports.flush();
    expect(r.handed.map((q) => q.chat.id)).toEqual(asked.map((c) => c.id));
    expect(r.bus.pending(CHAT_SEAT, r.handed[0]!.key)).toBe(false); // evicted from the inbox, still reported
  });

  it('a cycle report the cap evicted is not taken: its count is kept and reported again at the next cycle', async () => {
    const r = rig();
    for (let i = 0; i <= INBOX_PER_SEAT_MAX; i++) r.reports.push(chat(`viewer${i}`, `question number ${i}?`));
    r.reports.flush(); // the cycle report and the first question fall off the cap
    expect(r.bus.pending(CHAT_SEAT, CYCLE_KEY)).toBe(false);
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    r.reports.flush(); // no new line: the lost count is still posted
    const lines = r.bus.take('public').lines.filter((l) => l.includes(' cycle: '));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`${INBOX_PER_SEAT_MAX + 1} chat lines since the last chat report you saw`);
  });

  it('a taken cycle report starts the next count over', async () => {
    const r = rig();
    r.reports.push(chat('maple', 'gg'));
    r.reports.flush();
    r.bus.take('public').commit(); // a turn took the cycle report
    r.reports.push(chat('birch', 'nice'));
    r.reports.flush();
    expect(r.bus.take('public').lines.filter((l) => l.includes(' cycle: '))).toEqual(['chat chat cycle: "1 chat lines since the last chat report you saw, from birch (1)"']);
  });
});
