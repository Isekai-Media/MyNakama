// One message on the /avatar control channel (useAvatarStage): the renderer runs it, and a `companionPrefs` command is
// also handed to the page, so the page can resolve what it owns (the frame cap's URL > prefs > 30 precedence, contract C1)
// and call the renderer's setter. Bad text is ignored.
import { describe, it, expect, vi } from 'vitest';
import { CompanionPrefsFeed, deliverCommand } from './channelMessage.ts';

const renderer = () => ({ handleCommand: vi.fn() });

describe('deliverCommand', () => {
  it('runs every command on the renderer', () => {
    const r = renderer();
    deliverCommand(JSON.stringify({ v: 1, cmd: 'play', clip: 'wave' }), r);
    expect(r.handleCommand).toHaveBeenCalledWith({ v: 1, cmd: 'play', clip: 'wave' });
  });

  it('hands a companionPrefs command to the page too, after the renderer', () => {
    const r = renderer();
    const order: string[] = [];
    r.handleCommand.mockImplementation(() => order.push('renderer'));
    const onPrefs = vi.fn(() => order.push('page'));
    const prefs = { v: 1, cmd: 'companionPrefs', size: 1, energy: 'lively', range: 'everywhere', frameCap: 30 };
    deliverCommand(JSON.stringify(prefs), r, onPrefs);
    expect(onPrefs).toHaveBeenCalledWith(prefs);
    expect(order).toEqual(['renderer', 'page']);
  });

  it('other commands never reach the page; bad text reaches nobody', () => {
    const r = renderer();
    const onPrefs = vi.fn();
    deliverCommand(JSON.stringify({ v: 1, cmd: 'play', clip: 'wave' }), r, onPrefs);
    deliverCommand('not json', r, onPrefs);
    deliverCommand(new ArrayBuffer(2), r, onPrefs);
    expect(onPrefs).not.toHaveBeenCalled();
    expect(r.handleCommand).toHaveBeenCalledTimes(1);
  });

  it('a page handler that throws never breaks the channel', () => {
    const r = renderer();
    expect(() => deliverCommand(JSON.stringify({ v: 1, cmd: 'companionPrefs', size: 1 }), r, () => { throw new Error('page'); })).not.toThrow();
    expect(r.handleCommand).toHaveBeenCalledTimes(1);
  });

  // One dragon source (contracts 3 and 4): the studio's ops and its watch switch are the PAGE's, never the renderer's.
  it('a studio op goes to the page studio handler as sent, never to the renderer', () => {
    const r = renderer(), onStudioOp = vi.fn(), onStudioWatch = vi.fn();
    const op = { op: 'play', clip: 'wave' };
    deliverCommand(JSON.stringify({ v: 1, cmd: 'studio', op }), r, undefined, { onStudioOp, onStudioWatch });
    expect(onStudioOp).toHaveBeenCalledWith(op);
    expect(onStudioWatch).not.toHaveBeenCalled();
    expect(r.handleCommand).not.toHaveBeenCalled();
  });

  it('studioWatch on and off go to the page watch handler as booleans, never to the renderer; anything else is not a watch', () => {
    const r = renderer(), onStudioWatch = vi.fn();
    deliverCommand(JSON.stringify({ v: 1, cmd: 'studioWatch', on: true }), r, undefined, { onStudioWatch });
    deliverCommand(JSON.stringify({ v: 1, cmd: 'studioWatch', on: false }), r, undefined, { onStudioWatch });
    deliverCommand(JSON.stringify({ v: 1, cmd: 'studioWatch', on: 'yes' }), r, undefined, { onStudioWatch });
    expect(onStudioWatch.mock.calls).toEqual([[true], [false]]);
    expect(r.handleCommand).not.toHaveBeenCalled();
  });

  it('a page with no studio handlers drops studio messages quietly (the preview, the presenter, the Studio canvas)', () => {
    const r = renderer();
    expect(() => deliverCommand(JSON.stringify({ v: 1, cmd: 'studio', op: { op: 'play', clip: 'x' } }), r)).not.toThrow();
    deliverCommand(JSON.stringify({ v: 1, cmd: 'studioWatch', on: true }), r);
    expect(r.handleCommand).not.toHaveBeenCalled();
  });

  it('a studio handler that throws never breaks the channel', () => {
    const r = renderer();
    expect(() => deliverCommand(JSON.stringify({ v: 1, cmd: 'studio', op: {} }), r, undefined, { onStudioOp: () => { throw new Error('page'); } })).not.toThrow();
  });
});

// The move request's contract 2: the brain's move request enters here and goes to the renderer's move lane only,
// as it came (the lane parses it field by field); it never reaches the command switch, so it cannot become another command.
describe('deliverCommand: the move request', () => {
  it('a move goes to renderer.move as it came, never to handleCommand', () => {
    const r = { handleCommand: vi.fn(), move: vi.fn() };
    deliverCommand(JSON.stringify({ v: 1, cmd: 'move', place: 'facecam_perch' }), r);
    expect(r.move).toHaveBeenCalledWith({ v: 1, cmd: 'move', place: 'facecam_perch' });
    expect(r.handleCommand).not.toHaveBeenCalled();
  });

  it('a move carrying another command\'s fields still goes to the lane only (it refuses the shape there)', () => {
    const r = { handleCommand: vi.fn(), move: vi.fn() };
    deliverCommand(JSON.stringify({ cmd: 'move', action: 'walk', clip: 'event_raid_1', text: 'say this' }), r);
    expect(r.move).toHaveBeenCalledTimes(1);
    expect(r.handleCommand).not.toHaveBeenCalled();
  });

  it('a renderer without a move lane drops it quietly; a throwing lane never breaks the channel', () => {
    const plain = renderer();
    deliverCommand(JSON.stringify({ cmd: 'move', action: 'walk' }), plain);
    expect(plain.handleCommand).not.toHaveBeenCalled();
    const r = { handleCommand: vi.fn(), move: vi.fn(() => { throw new Error('lane'); }) };
    expect(() => deliverCommand(JSON.stringify({ cmd: 'move', action: 'walk' }), r)).not.toThrow();
  });
});

// The OBS live swap, Part A: the page hears every companionPrefs command (a reconnect's greeting, a prefs change, a
// profile change, a companion switch), so an open overlay page can read the species again and follow a switch.
describe('CompanionPrefsFeed (useAvatarStage.onCompanionPrefs)', () => {
  const prefs = { v: 1, cmd: 'companionPrefs', size: 1, energy: 'calm', range: 'everywhere', frameCap: 30 } as const;

  it('hands each companionPrefs command on the channel to every subscriber, as it came; the renderer runs it first', () => {
    const feed = new CompanionPrefsFeed();
    const r = renderer();
    const order: string[] = [];
    r.handleCommand.mockImplementation(() => order.push('renderer'));
    const a = vi.fn(() => order.push('a')), b = vi.fn(() => order.push('b'));
    feed.on(a); feed.on(b);
    deliverCommand(JSON.stringify(prefs), r, (cmd) => feed.emit(cmd));
    deliverCommand(JSON.stringify(prefs), r, (cmd) => feed.emit(cmd)); // the same prefs again (a reconnect): heard again
    expect(a).toHaveBeenCalledTimes(2);
    expect(a).toHaveBeenCalledWith(prefs);
    expect(b).toHaveBeenCalledWith(prefs);
    expect(order).toEqual(['renderer', 'a', 'b', 'renderer', 'a', 'b']);
    deliverCommand(JSON.stringify({ v: 1, cmd: 'play', clip: 'wave' }), r, (cmd) => feed.emit(cmd));
    expect(a).toHaveBeenCalledTimes(2); // no other command reaches it
  });

  it('the unsubscribe stops it; a subscriber that throws breaks neither the channel nor the others', () => {
    const feed = new CompanionPrefsFeed();
    const bad = vi.fn(() => { throw new Error('the page'); }), good = vi.fn();
    feed.on(bad);
    const off = feed.on(good);
    expect(() => feed.emit(prefs)).not.toThrow();
    expect(good).toHaveBeenCalledTimes(1);
    off();
    feed.emit(prefs);
    expect(good).toHaveBeenCalledTimes(1);
    expect(bad).toHaveBeenCalledTimes(2);
  });

  it('a subscriber that unsubscribes while it is called does not cut the others short', () => {
    const feed = new CompanionPrefsFeed();
    const later = vi.fn();
    const off = feed.on(() => off());
    feed.on(later);
    feed.emit(prefs);
    expect(later).toHaveBeenCalledTimes(1);
  });
});
