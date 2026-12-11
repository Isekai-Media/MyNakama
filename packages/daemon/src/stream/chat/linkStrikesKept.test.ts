/**
 * Link strikes are kept: each viewer's count of refused links survives a restart
 * and a new stream. The first `LinkStrikes` counted in
 * memory only. The kept count is one number on the viewer's row in the record (`viewers.link_strikes`, keyed by
 * platform and platform user id), read when a viewer is first struck in a run and raised by one on every strike. It is
 * a number only: nothing happens at any count. What is spoken is unchanged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { ChatDispatcher, type LinkRefusal } from './dispatcher.js';
import { EventBus } from '../../core/eventBus.js';
import { defaultAvatarConfig } from '../../avatar/types.js';
import { LINK_REFUSAL_SETTINGS, LinkStrikes, type KeptLinkStrikes, type StoredRoles } from './linkStrikes.js';
import { MemoryDb } from '../../memory/record/store.js';
import { startRecording } from '../../memory/record/recorder.js';
import { StreamSessions } from '../../memory/record/session.js';
import type { ChatEvent } from './types.js';
import type { PersonaConfig } from '../../personas/types.js';

let dir: string;
let file: string;
const open: MemoryDb[] = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-strikes-kept-test-')); file = join(dir, 'nakama-memory.db'); });
afterEach(() => {
  for (const db of open.splice(0)) { try { db.close(); } catch { /* closed */ } }
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/** A daemon start over the same file: a new store, and the kept strikes read from it. */
function start(): { db: MemoryDb; kept: KeptLinkStrikes } {
  const db = MemoryDb.open({ path: file });
  open.push(db);
  return { db, kept: { count: (c) => db.linkStrikes(c), add: (c) => db.addLinkStrike(c) } };
}
/** A daemon stop: the store closed, as at a clean exit. */
function stop(db: MemoryDb): void { db.close(); open.splice(open.indexOf(db), 1); }

let n = 0;
const chat = (extra: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id: `l-${++n}`, ts: 1_000 + n, platform: 'twitch', userId: 'u-1', username: 'sam', displayName: 'Sam', message: 'see evil.example/claim', senderRole: 'viewer', ...extra });
const keptIn = (db: MemoryDb): Array<{ platform: string; user_key: string; link_strikes: number }> =>
  db.db.all('SELECT platform, user_key, link_strikes FROM viewers WHERE link_strikes > 0 ORDER BY platform, user_key');

describe('the kept count (red first: the count was in memory only, so a new service started at one)', () => {
  it('strikes survive a restart: a new service over the same store goes on from the kept count', () => {
    const a = start();
    const first = new LinkStrikes(LINK_REFUSAL_SETTINGS.spokenPerViewer, a.kept);
    expect(first.strike(chat())).toEqual({ count: 1, step: 'no' });
    stop(a.db);
    const b = start();
    const second = new LinkStrikes(LINK_REFUSAL_SETTINGS.spokenPerViewer, b.kept);
    expect(second.strike(chat())).toEqual({ count: 2, step: 'warning' });
    expect(second.strike(chat())).toEqual({ count: 3, step: 'silent' });
    expect(keptIn(b.db)).toEqual([{ platform: 'twitch', user_key: 'id:u-1', link_strikes: 3 }]);
  });

  it('a new stream keeps them: no session start or stop resets the count', () => {
    const a = start();
    const strikes = new LinkStrikes(LINK_REFUSAL_SETTINGS.spokenPerViewer, a.kept);
    a.db.startSession({ id: 's1', startedAt: 1, source: 'streamerbot', platforms: ['twitch'] });
    expect(strikes.strike(chat()).count).toBe(1);
    a.db.stopSession({ id: 's1' }, 2);
    a.db.startSession({ id: 's2', startedAt: 3, source: 'streamerbot', platforms: ['twitch'] });
    expect(strikes.strike(chat()).count).toBe(2);
    stop(a.db);
    const b = start(); // and the next stream, after a restart
    b.db.startSession({ id: 's3', startedAt: 4, source: 'streamerbot', platforms: ['twitch'] });
    expect(new LinkStrikes(LINK_REFUSAL_SETTINGS.spokenPerViewer, b.kept).strike(chat()).count).toBe(3);
  });

  it('a Twitch and a Kick viewer with the same name are two counts, kept apart in the file', () => {
    const a = start();
    const strikes = new LinkStrikes(LINK_REFUSAL_SETTINGS.spokenPerViewer, a.kept);
    strikes.strike(chat());
    strikes.strike(chat());
    expect(strikes.strike(chat({ platform: 'kick', userId: 'k-9' }))).toEqual({ count: 1, step: 'no' });
    stop(a.db);
    const b = start();
    expect(keptIn(b.db)).toEqual([
      { platform: 'kick', user_key: 'id:k-9', link_strikes: 1 },
      { platform: 'twitch', user_key: 'id:u-1', link_strikes: 2 },
    ]);
    // The same name under a new login keeps the id's count; a login with no id is its own count.
    expect(b.kept.count(chat({ username: 'sam_new' }))).toBe(2);
    expect(b.kept.count(chat({ userId: undefined }))).toBe(0);
  });

  it('the kept row is the viewer\'s one row: a later saved line from them adds to it, and their line count is not raised by a strike', () => {
    const a = start();
    new LinkStrikes(LINK_REFUSAL_SETTINGS.spokenPerViewer, a.kept).strike(chat());
    a.db.chat(chat({ message: 'hello' }), 's1');
    expect(a.db.db.all('SELECT user_key, line_count, link_strikes FROM viewers')).toEqual([{ user_key: 'id:u-1', line_count: 1, link_strikes: 1 }]);
  });

  it('a test line (the "Test persona" flow) is counted for the run but never kept', () => {
    const a = start();
    const strikes = new LinkStrikes(LINK_REFUSAL_SETTINGS.spokenPerViewer, a.kept);
    expect(strikes.strike(chat({ test: true })).count).toBe(1);
    expect(keptIn(a.db)).toEqual([]);
  });

  it('a store that cannot be read or written leaves the count to this run (never a throw into chat)', () => {
    const broken: KeptLinkStrikes = { count: () => { throw new Error('locked'); }, add: () => { throw new Error('locked'); } };
    const strikes = new LinkStrikes(LINK_REFUSAL_SETTINGS.spokenPerViewer, broken);
    expect(strikes.strike(chat())).toEqual({ count: 1, step: 'no' });
    expect(strikes.strike(chat())).toEqual({ count: 2, step: 'warning' });
  });

  it('the daemon\'s recording hands the kept count to the chat side (the wiring `index.ts` passes on)', () => {
    const bus = new EventBus();
    const recording = startRecording({ path: file, bus, sessions: new StreamSessions({ bus, newId: () => 's1' }) })!;
    try {
      const strikes = new LinkStrikes(LINK_REFUSAL_SETTINGS.spokenPerViewer, recording.linkStrikes);
      strikes.strike(chat());
      expect(recording.linkStrikes.count(chat())).toBe(1);
    } finally { recording.close(); }
  });
});

describe('the dispatcher over the kept count: what is spoken is unchanged, and nothing happens at any count', () => {
  const persona: PersonaConfig = {
    id: 'p', name: 'Nova', displayName: 'Nova', color: '#8b5cf6', enabled: true,
    cli: { command: 'mock', args: [], cwd: null, env: {} }, claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: 'R:', closeMarker: 'E', skipMarker: 'S:' },
    filters: { respondToMentions: ['nova'], respondToKeywords: [], respondToQuestions: true, ignorePrefixes: ['!'], ignoreSenders: [] },
    cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
    limits: { replyMaxChars: 400 },
    streamerBot: { replyActionName: 'Nova Reply', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
    commands: [],
    avatar: defaultAvatarConfig(), tts: { enabled: false }, sprite: { enabled: false },
  };
  const tick = () => new Promise((r) => setTimeout(r, 20));

  function daemon(kept: KeptLinkStrikes, viewerRoles?: StoredRoles) {
    let t = 1_000_000;
    const bus = new EventBus();
    const mod = { persona, state: 'running', write: vi.fn(), recordChatLifecycle: vi.fn(), onDecoderBlock: () => () => undefined };
    const manager = { list: () => [mod], get: () => mod } as never;
    const watch = { assess: vi.fn(() => ({ action: 'wake' as const, rule: null, context: [] })), admit: vi.fn(() => true) };
    const sb = { doAction: vi.fn(), doActionAwait: vi.fn(), sendBotReply: vi.fn() };
    const refused: LinkRefusal[] = [];
    const dispatcher = new ChatDispatcher({
      bus, manager, viewers: { touch: vi.fn(async () => null) } as never, sb: sb as never, watch,
      companion: { on: () => true },
      onLinkRefused: (r) => refused.push(r), now: () => t, linkRefusal: LINK_REFUSAL_SETTINGS, keptLinkStrikes: kept,
      ...(viewerRoles ? { viewerRoles } : {}),
    });
    const send = async (c: ChatEvent, gapMs = 31_000) => { bus.publish({ type: 'chat.message', chat: c }); await tick(); t += gapMs; };
    return { refused, send, sb, mod, dispatcher };
  }

  it('after a restart, a viewer at one strike gets the warning, not a fresh no', async () => {
    const a = start();
    const before = daemon(a.kept);
    await before.send(chat());
    expect(before.refused.map((r) => r.step)).toEqual(['no']);
    stop(a.db);
    const b = start();
    const after = daemon(b.kept);
    await after.send(chat());
    expect(after.refused.map((r) => [r.step, r.count])).toEqual([['warning', 2]]);
    await after.send(chat());
    expect(after.refused).toHaveLength(1); // the third is counted in silence, as before
    expect(keptIn(b.db)[0]!.link_strikes).toBe(3);
  });

  it('a silenced link still counts: past the spoken count, and inside the spoken window', async () => {
    const a = start();
    const d = daemon(a.kept);
    await d.send(chat(), 0);
    await d.send(chat({ userId: 'u-2', username: 'kai', displayName: 'Kai' }), 31_000); // inside the window: not spoken
    await d.send(chat()); // the warning
    await d.send(chat());
    await d.send(chat());
    expect(d.refused.map((r) => r.step)).toEqual(['no', 'warning']);
    expect(keptIn(a.db)).toEqual([
      { platform: 'twitch', user_key: 'id:u-1', link_strikes: 4 },
      { platform: 'twitch', user_key: 'id:u-2', link_strikes: 1 },
    ]);
  });

  it('the streamer never gets a strike; a moderator the streamer promoted is exempt by the one setting; a badge alone is not', async () => {
    const a = start();
    a.db.chat(chat({ userId: 'm-1', username: 'mod', message: 'hi' }), null);
    const id = a.db.db.get<{ id: number }>("SELECT id FROM viewers WHERE user_key = 'id:m-1'")!.id;
    expect(a.db.setViewerRole(id, 'moderator')).toBe('moderator');
    const d = daemon(a.kept, { role: (c) => a.db.viewerRole(c) });
    await d.send(chat({ senderRole: 'streamer', userId: 's-0', username: 'samrivers' }));
    await d.send(chat({ userId: 'm-1', username: 'mod' }));
    expect(d.refused).toEqual([]);
    expect(keptIn(a.db)).toEqual([]);
    // A platform badge with no stored role is a viewer: struck and kept.
    await d.send(chat({ senderRole: 'moderator', userId: 'b-2', username: 'badge' }));
    expect(d.refused.map((r) => [r.username, r.step])).toEqual([['badge', 'no']]);
    expect(keptIn(a.db)).toEqual([{ platform: 'twitch', user_key: 'id:b-2', link_strikes: 1 }]);
    // Demoted: the next link is a strike from zero (none was kept while they were a moderator).
    expect(a.db.setViewerRole(id, 'viewer')).toBe('viewer');
    await d.send(chat({ userId: 'm-1', username: 'mod' }));
    expect(keptIn(a.db).find((r) => r.user_key === 'id:m-1')?.link_strikes).toBe(1);
  });

  it('no action at any count: ten links from one viewer are ten strikes, and nothing is posted, banned, timed out or hidden', async () => {
    const a = start();
    const d = daemon(a.kept);
    for (let i = 0; i < 10; i++) await d.send(chat());
    expect(keptIn(a.db)[0]!.link_strikes).toBe(10);
    expect(d.sb.doAction).not.toHaveBeenCalled();
    expect(d.sb.doActionAwait).not.toHaveBeenCalled();
    expect(d.sb.sendBotReply).not.toHaveBeenCalled();
    expect(d.mod.write).not.toHaveBeenCalled();
  });
});
