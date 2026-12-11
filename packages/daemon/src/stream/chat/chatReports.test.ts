/**
 * Chat never drops: every chat line reaches the chat seat, a cycle report names who spoke
 * and how much, and an unmentioned question is a report of its own, handed on for a turn. The real store, the real
 * bus and the real chat seat; the clock is fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { BrainBus, type Seat } from '../../brain/bus.js';
import { ChatStore } from './store.js';
import { CHAT_REPORT_EVERY_MS, ChatReports, isQuestion, questionKey, type ReportedQuestion } from './chatReports.js';
import type { ChatEvent } from './types.js';

let n = 0;
const chat = (username: string, message: string, extra: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id: `c-${++n}`, ts: Date.now(), platform: 'twitch', username, displayName: username, message, senderRole: 'viewer', ...extra });

function rig(opts: { mentioned?: (c: ChatEvent) => boolean } = {}) {
  const busLog = vi.fn();
  const bus = new BrainBus(Date.now, busLog);
  const joined = bus.join({ id: 'chat', source: 'chat' });
  if (!joined.ok) throw new Error(joined.why);
  const posts: string[] = [];
  const seat: Seat = { ...joined.seat, post: (r) => { posts.push(r.kind); return joined.seat.post(r); } };
  const questions: ReportedQuestion[] = [];
  const reports = new ChatReports({
    seat, clean: (text) => text,
    mentioned: opts.mentioned ?? ((c) => /@tovar/i.test(c.message)),
    onQuestions: (qs) => questions.push(...qs),
  });
  const store = new ChatStore();
  const arrive = (c: ChatEvent) => { if (store.push(c)) reports.push(c); };
  return { bus, busLog, posts, questions, reports, store, arrive };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-17T20:00:00')); for (const fn of Object.values(log)) fn.mockClear(); });
afterEach(() => { vi.useRealTimers(); });

describe('no line is lost in', () => {
  it('a 50-line burst from 2 chatters: 50 in the store, no line report (the recent block reads them), one cycle report naming both', async () => {
    const r = rig();
    r.reports.start();
    for (let i = 0; i < 50; i++) r.arrive(chat(i % 2 ? 'maple' : 'birch', `line ${i}`));
    expect(r.store.recent().length).toBe(50);
    expect(r.posts.filter((k) => k === 'line')).toEqual([]);
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    expect(r.posts.filter((k) => k === 'cycle')).toHaveLength(1);
    const lines = r.bus.take('public').lines;
    const cycle = lines.filter((l) => l.startsWith('chat chat cycle:'));
    expect(cycle).toEqual(['chat chat cycle: "50 chat lines since the last chat report you saw, from birch (25), maple (25)"']);
    // No line rides the bus, so the burst pushes nothing off the seat's cap.
    expect(lines.filter((l) => l.startsWith('chat chat line:'))).toEqual([]);
    expect(r.busLog.mock.calls.filter(([f]) => f.evt === 'bus.report-dropped')).toEqual([]);
    r.reports.stop();
  });

  it('a cycle report nobody took yet is carried: the next one counts every line since the last one taken', async () => {
    const r = rig();
    r.reports.start();
    r.arrive(chat('maple', 'one'));
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    r.arrive(chat('birch', 'two'));
    r.arrive(chat('birch', 'three'));
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    const taken = r.bus.take('public');
    expect(taken.lines.filter((l) => l.includes(' cycle: '))).toEqual(['chat chat cycle: "3 chat lines since the last chat report you saw, from birch (2), maple (1)"']);
    taken.commit();
    r.arrive(chat('maple', 'four'));
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    expect(r.bus.take('public').lines.filter((l) => l.includes(' cycle: '))).toEqual(['chat chat cycle: "1 chat lines since the last chat report you saw, from maple (1)"']);
    r.reports.stop();
  });

  it('a quiet cycle posts nothing', async () => {
    const r = rig();
    r.reports.start();
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS * 3);
    expect(r.posts).toEqual([]);
    r.reports.stop();
  });
});

describe('a viewer`s question reaches the brain', () => {
  it('an unmentioned question with no one speaking is a question report within one cycle, handed on for a turn', async () => {
    const r = rig();
    r.reports.start();
    const q = chat('maple', 'what game is this');
    r.arrive(q);
    expect(r.questions).toEqual([]); // not before the cycle
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    expect(r.questions).toEqual([{ chat: q, key: questionKey(q) }]);
    expect(r.bus.take('public').lines).toContain('chat chat question: "maple asked: what game is this"');
    expect(r.questions.every((x) => r.bus.pending('chat', x.key))).toBe(true);
    r.reports.stop();
  });

  it('plain lines only: no question is handed on', async () => {
    const r = rig();
    r.reports.start();
    for (const text of ['gg', 'lol nice', 'that was close']) r.arrive(chat('maple', text));
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    expect(r.questions).toEqual([]);
    expect(r.posts).toEqual(['cycle']);
    r.reports.stop();
  });

  it('a mentioned question keeps the mention road: it is not a question report', async () => {
    const r = rig();
    r.reports.start();
    r.arrive(chat('maple', '@tovar what game is this?'));
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    expect(r.questions).toEqual([]);
    expect(r.posts).not.toContain('question');
    r.reports.stop();
  });
});

describe('the question test', () => {
  it.each([
    ['what game is this', true], ['is this ranked?', true], ['How long have you been live', true], ['anyone else lagging', true],
    ['  Can   you hear me', true], ['ok?', true], ['why', true],
    ['gg', false], ['this is fine', false], ['whatever lol', false], ['', false], ['island time', false],
  ])('%j is a question: %s', (text, want) => {
    expect(isQuestion(text)).toBe(want);
  });
});

describe('the question key', () => {
  it('a 72-character message id: the key is posted and looked up as the same key, so the question still waits', async () => {
    const r = rig();
    r.reports.start();
    const q = chat('maple', 'what game is this', { id: 'm'.repeat(72) });
    r.arrive(q);
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    const [asked] = r.questions;
    expect(asked!.key.length).toBeLessThanOrEqual(80);
    expect(r.bus.pending('chat', asked!.key)).toBe(true);
    r.reports.stop();
  });

  it('two ids that share a long prefix get two keys of one fixed length, and both questions wait', async () => {
    const r = rig();
    r.reports.start();
    const a = chat('maple', 'what game is this', { id: `${'p'.repeat(100)}-a` });
    const b = chat('birch', 'is this ranked?', { id: `${'p'.repeat(100)}-b` });
    r.arrive(a); r.arrive(b);
    await vi.advanceTimersByTimeAsync(CHAT_REPORT_EVERY_MS);
    const keys = r.questions.map((x) => x.key);
    expect(new Set(keys).size).toBe(2);
    expect(new Set(keys.map((k) => k.length)).size).toBe(1);
    expect(keys.every((k) => r.bus.pending('chat', k))).toBe(true);
    expect(r.bus.take('public').lines.filter((l) => l.startsWith('chat chat question:'))).toHaveLength(2);
    r.reports.stop();
  });
});
