/**
 * The streamer can turn the saving of what was said off, and can move the memory file out of a
 * cloud-synced folder into Nakama's private one. The switch never stops moderation; the move never deletes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { EventBus } from '../../core/eventBus.js';
import { ChatStore } from '../../stream/chat/store.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import { MEMORY_DB_FILE } from '../knowledge/paths.js';
import { APP_PRIVATE_FOLDER } from '../knowledge/root.js';
import { SPOKEN_UTTERANCE_TOPIC } from '../../voice/utterance.js';
import { openDb } from './engine.js';
import { memoryFilePath, memorySaving, privateMemoryDir } from './location.js';
import { MarkKeeper } from './moderationMarks.js';
import { startRecording } from './recorder.js';
import { StreamSessions } from './session.js';

let dir: string;
const closers: Array<() => void> = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-saving-test-')); });
afterEach(() => {
  for (const c of closers.splice(0)) { try { c(); } catch { /* closed */ } }
  rmSync(dir, { recursive: true, force: true }); vi.clearAllMocks();
});
const file = () => join(dir, 'chosen', MEMORY_DB_FILE);
const marksFile = () => join(dir, 'private', 'moderation-marks.json');
const line = (id: string, over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id, ts: 1000, platform: 'twitch', userId: 'u1', username: 'sam', displayName: 'Sam', message: `line ${id}`, ...over });

function rig(saving: () => boolean, path = file()) {
  const bus = new EventBus();
  const sessions = new StreamSessions({ bus });
  mkdirSync(dirname(path), { recursive: true });
  const rec = startRecording({ path, bus, sessions, saving })!;
  closers.push(() => rec.close());
  const keeper = new MarkKeeper({ file: marksFile(), recording: rec });
  const store = new ChatStore({ onAccepted: (e, h) => rec.saveChat(e, h), audit: (r) => keeper.save(r) });
  store.restoreMarks(keeper.restore());
  const say = (id: string) => {
    const chat = line(id);
    if (store.push(chat)) bus.publish({ type: 'chat.message', chat });
    bus.publish({ type: 'mic.sentence', id: `m-${id}`, text: 'what the streamer said', heardAt: 1100, at: 1200, fate: 'answered', replyIds: [`s-${id}`] });
    bus.publish({ type: 'reply.working', personaId: 'haru', chatId: id, trigger: 'mention', platform: 'twitch', ts: 1250 } as never);
    bus.publish({ type: 'reply.sent', personaId: 'haru', chatId: id, text: 'the companion answered', action: 'send', platform: 'twitch', ts: 1300, replyId: `r-${id}` });
    bus.publish({ type: SPOKEN_UTTERANCE_TOPIC, personaId: 'haru', replyId: `s-${id}`, phraseIndex: 0, text: 'spoken words', startedAt: 1400, source: 'conversation' });
    bus.publish({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'Kit', ts: 1500 });
  };
  return { bus, rec, store, say, rows: () => rec.reader.newest()?.id ?? 0 };
}

describe('the off switch', () => {
  it('is on unless the setting says off, and reads the setting each time', () => {
    expect(memorySaving({})).toBe(true);
    expect(memorySaving({ memory: { save: true } })).toBe(true);
    expect(memorySaving({ memory: { save: false } })).toBe(false);
  });

  it('saving off: a chat line, a mic sentence, a reply, a spoken line and an event give 0 new rows; on again, they are saved', () => {
    let on = true;
    const r = rig(() => on);
    r.say('a');
    const before = r.rows();
    expect(before).toBe(5); // chat (mentioned), mic, reply, spoken, event

    on = false;
    r.say('b');
    expect(r.rows()).toBe(before);
    expect(r.rec.reader.since(0).map((e) => e.extId)).not.toContain('b');
    expect(r.rec.status().failed).toBe(0);
    // No summary of what was said is saved either.
    expect(r.rec.saveSummary('Chat talked about the boss fight.', r.rec.summaryOwner())).toBe(false);

    on = true;
    r.say('c');
    expect(r.rows()).toBe(before + 5);
  });

  it('saving off never stops moderation: a hide takes effect at once, is kept, and is in force after a restart', async () => {
    const r = rig(() => false);
    r.store.push(line('a'));
    expect(r.rows()).toBe(0); // the line itself was not saved
    const hidden = await r.store.hide('a', 'line');
    expect(hidden).toMatchObject({ type: 'chat.hidden', ids: ['a'] });
    expect(hidden).not.toHaveProperty('persisted'); // kept: the mark is written even with saving off
    expect(r.store.recent()).toEqual([]);
    expect(r.rec.activeMarks()).toHaveLength(1);
    r.rec.close();

    const again = rig(() => false); // the restart, saving still off
    expect(again.store.visibility().marks.map((m) => m.chatEventId)).toEqual(['a']);
    again.store.push(line('a'));
    expect(again.store.recent()).toEqual([]);
    expect(again.rows()).toBe(0);
  });

  it('a line saved before the switch went off is still marked hidden when it is hidden with saving off', async () => {
    let on = true;
    const r = rig(() => on);
    const chat = line('a');
    r.store.push(chat); r.bus.publish({ type: 'chat.message', chat });
    on = false;
    r.bus.publish(await r.store.hide('a', 'line') as never);
    expect(r.rec.reader.since(0).map((e) => [e.extId, e.hidden])).toEqual([['a', true]]);
  });
});

describe('where the file is kept', () => {
  it('the chosen Nakama folder by default; the private folder when the setting says so', () => {
    expect(memoryFilePath({}, 'D:\\data', 'C:\\Docs\\Nakama')).toBe(join('C:\\Docs\\Nakama', MEMORY_DB_FILE));
    expect(memoryFilePath({ memory: { save: true, private: true } }, 'D:\\data', 'C:\\Docs\\Nakama')).toBe(join('D:\\data', APP_PRIVATE_FOLDER, MEMORY_DB_FILE));
    expect(privateMemoryDir('D:\\data')).toBe(join('D:\\data', APP_PRIVATE_FOLDER));
  });
});

describe('the move to the private folder', () => {
  const target = () => join(dir, 'private', APP_PRIVATE_FOLDER, MEMORY_DB_FILE);

  it('lands every row, mark and viewer in the new file, leaves the old file in place, and saves there from then on', async () => {
    const r = rig(() => true);
    for (let i = 0; i < 300; i++) r.rec.saveChat(line(`c${i}`, { ts: 1000 + i }), false);
    r.say('a');
    r.store.push(line('h'));
    await r.store.hide('h', 'line');
    const rowsBefore = r.rows();
    expect(rowsBefore).toBe(306);

    await r.rec.moveTo(target());
    expect(r.rec.status().path).toBe(target());
    expect(r.rows()).toBe(rowsBefore);
    expect(r.rec.reader.viewers({})).toHaveLength(1);
    expect(r.rec.activeMarks()).toHaveLength(1);

    // The old file is still there, whole, and closed cleanly.
    expect(existsSync(file())).toBe(true);
    const old = openDb(file(), { readOnly: true });
    expect(old.get<{ n: number }>('SELECT COUNT(*) AS n FROM entries')?.n).toBe(rowsBefore);
    expect(old.get<{ value: string }>("SELECT value FROM meta WHERE key = 'clean_close'")?.value).toBe('1');
    old.close();

    // New lines and a new hide go to the new file only.
    r.say('z');
    r.store.push(line('h2'));
    await r.store.hide('h2', 'line');
    expect(r.rows()).toBe(rowsBefore + 6);
    expect(r.rec.activeMarks()).toHaveLength(2);
    const stale = openDb(file(), { readOnly: true });
    expect(stale.get<{ n: number }>('SELECT COUNT(*) AS n FROM entries')?.n).toBe(rowsBefore);
    stale.close();

    // And it is all there after a restart on the new file.
    r.rec.close();
    const again = rig(() => true, target());
    expect(again.rows()).toBe(rowsBefore + 6);
    expect(again.store.visibility().marks).toHaveLength(2);
  });

  it('never overwrites a file already there, and keeps saving where it was', async () => {
    const r = rig(() => true);
    r.say('a');
    const t = target();
    mkdirSync(dirname(t), { recursive: true });
    const other = startRecording({ path: t, bus: new EventBus(), sessions: new StreamSessions({ bus: new EventBus() }) })!;
    other.saveChat(line('theirs'), false);
    other.close();
    await expect(r.rec.moveTo(t)).rejects.toMatchObject({ code: 'memory_file_exists' });
    expect(r.rec.status().path).toBe(file());
    r.say('b');
    expect(r.rows()).toBe(10);
    const kept = openDb(t, { readOnly: true });
    expect(kept.all<{ ext_id: string }>('SELECT ext_id FROM entries').map((x) => x.ext_id)).toEqual(['theirs']);
    kept.close();
  });

  it('a move that fails after the copy leaves no half-made file behind and keeps saving where it was', async () => {
    const r = rig(() => true);
    r.say('a');
    await expect(r.rec.moveTo(target(), async () => { throw new Error('settings could not be written'); })).rejects.toThrow('settings could not be written');
    expect(existsSync(target())).toBe(false);
    expect(r.rec.status().path).toBe(file());
    r.say('b');
    expect(r.rows()).toBe(10);
  });

  it('a file that is not a memory file at the target is refused, not replaced', async () => {
    const r = rig(() => true);
    const t = target();
    mkdirSync(join(dir, 'private', APP_PRIVATE_FOLDER), { recursive: true });
    writeFileSync(t, 'not a database');
    await expect(r.rec.moveTo(t)).rejects.toMatchObject({ code: 'memory_file_exists' });
  });
});
