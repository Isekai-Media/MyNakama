/** The Memory timeline's adapter: saved lines as entries with day dividers, the kind filter, and the facts lines. */
import { expect, it } from 'vitest';
import type { RecordLine, RecordSession } from '../api/record.ts';
import {
  HIDDEN_MARK, KIND_LABEL, NO_STREAM_DATE, TEST_MARK, byKind, kindChips, storePill, streamDetail, streamState, streamTitle,
  timelineEntry, timelineItems, viewerDetail,
} from './memoryTimeline.ts';

const DAY = 24 * 60 * 60_000;
const T = new Date(2026, 10, 18, 12, 3).getTime();
const line = (over: Partial<RecordLine> = {}): RecordLine => ({
  id: 1, session: 1, sessionStartedAt: T, ts: T, kind: 'chat', who: 'Sam', platform: 'twitch', viewer: 1, test: false, hidden: false, text: 'hello', ...over,
});

it('an entry carries who, the kind in words, the words, the time and its machine time, from the line itself', () => {
  const e = timelineEntry(line({ kind: 'reply', who: 'tovar', text: 'hi' }), false);
  expect(e).toMatchObject({ who: 'tovar', text: 'hi', marks: [], dateTime: new Date(T).toISOString() });
  expect(e.kind.label).toBe(KIND_LABEL.reply);
  expect(e.time).toBe(new Date(T).toLocaleTimeString());
  expect(e.stream).toBeUndefined();
});

it('marks a test line and a hidden line, and only a mention takes a colour', () => {
  expect(timelineEntry(line({ test: true, hidden: true }), false).marks).toEqual([TEST_MARK, HIDDEN_MARK]);
  const tones = (['mic', 'chat', 'mention', 'event', 'reply'] as const).map((kind) => timelineEntry(line({ kind }), false).kind.tone);
  expect(tones).toEqual(['idle', 'idle', 'active', 'idle', 'idle']);
});

it('a list across sessions names each line\'s session, or that it was said outside one (Sessions)', () => {
  expect(timelineEntry(line(), true).stream).toBe(`session of ${new Date(T).toLocaleDateString()}`);
  expect(NO_STREAM_DATE).toBe('no session');
  expect(timelineEntry(line({ session: null, sessionStartedAt: null }), true).stream).toBe(NO_STREAM_DATE);
});

it('a divider comes before the first line of each day, in the order given', () => {
  const items = timelineItems([line({ id: 1 }), line({ id: 2, ts: T + 60_000 }), line({ id: 3, ts: T + DAY })], false);
  expect(items.map((i) => i.type)).toEqual(['day', 'entry', 'entry', 'day', 'entry']);
  expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  expect(timelineItems([], false)).toEqual([]);
});

it('the kind filter offers everything, then only the kinds held, with counts', () => {
  const rows = [line({ id: 1 }), line({ id: 2, kind: 'event' }), line({ id: 3 })];
  expect(kindChips(rows)).toEqual([
    { id: 'all', label: 'Everything', count: 3 },
    { id: 'chat', label: 'chat', count: 2 },
    { id: 'event', label: 'event', count: 1 },
  ]);
  expect(byKind(rows, 'event').map((r) => r.id)).toEqual([2]);
  expect(byKind(rows, 'all')).toHaveLength(3);
});

it('a stream says when it ran, where, its title and game, and how long; a running one says so', () => {
  const s: RecordSession = { id: 3, startedAt: T, endedAt: T + 58 * 60_000, source: 'live', platforms: ['twitch', 'youtube'], title: 'Cozy', game: 'Tunic' };
  expect(streamTitle(s)).toContain(' to ');
  expect(streamDetail(s)).toBe('twitch, youtube · Cozy · Tunic · 58 min');
  expect(streamState(s)).toBeUndefined();
  const running = { ...s, endedAt: null, source: 'persona-on', title: null, game: null };
  expect(streamTitle(running)).toContain('running');
  expect(streamDetail(running)).toBe('not live');
  expect(streamState(running)).toEqual({ tone: 'ok', label: 'Running' });
});

it('the memory file pill: reading, waiting, not running, read only, saving off, saving', () => {
  const on = { on: true as const, path: 'p', bytes: 1, rows: 1, lastSavedAt: null, waiting: 0, failed: 0, dropped: 0, state: 'ok' as const };
  expect(storePill(null).label).toBe('Reading');
  expect(storePill(null, true).label).toBe('Waiting');
  expect(storePill({ on: false }).label).toBe('Not running');
  expect(storePill({ ...on, state: 'read-only' }).label).toBe('Read only');
  expect(storePill({ ...on, saving: false }).label).toBe('Saving off');
  expect(storePill(on)).toEqual({ tone: 'ok', label: 'Saving' });
});

// Overnight J: the companion's lines and the person's (the user's mic, a viewer's chat or mention) are told apart.
it('the companion\'s reply is the companion speaking; mic, chat and mention are a person; an event is neither', () => {
  const speakers = (['mic', 'chat', 'mention', 'event', 'reply'] as const).map((kind) => timelineEntry(line({ kind }), false).speaker);
  expect(speakers).toEqual(['person', 'person', 'person', undefined, 'companion']);
});

it('a viewer\'s facts name the platform as a person reads it', () => {
  const v = { id: 1, platform: 'youtube', username: 'sam', displayName: 'Sam', firstSeen: T, lastSeen: T, lineCount: 2, sessionCount: 1, role: 'viewer', linkStrikes: 0 } as const;
  expect(viewerDetail(v)).toMatch(/^YouTube · 2 lines · last seen /);
});
