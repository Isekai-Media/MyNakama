/** The Streamer screen's adapter: what its old tiles, chat header and Listen row worked out, as data. */
import { describe, expect, it } from 'vitest';
import { chatEmpty, eventRowProps, glanceView, listenDestination, loadPill, platformChips, UNKNOWN } from './streamer.ts';

const when = (ts: number) => `t${ts}`;

describe('the chat card', () => {
  it('counts each platform in its chip, All included', () => {
    expect(platformChips([{ platform: 'twitch' }, { platform: 'kick' }, { platform: 'twitch' }]).map((c) => [c.id, c.count]))
      .toEqual([['all', 3], ['twitch', 2], ['youtube', 0], ['kick', 1]]);
  });
  it('says why there is no chat, by Streamer.bot\'s state', () => {
    expect(chatEmpty('connected').body).toContain('Streamer.bot is connected');
    expect(chatEmpty('reconnecting').body).toContain('WebSocket Server');
    expect(chatEmpty('disconnected').body).toContain('not connected');
  });
  it('with the daemon away it waits, and never claims the state of Streamer.bot or an empty chat', () => {
    const away = chatEmpty('disconnected', 'disconnected');
    expect(away.title).toBe('Waiting for Nakama'); expect(away.body).not.toContain('Streamer.bot');
  });
});

describe('the events card', () => {
  it('keeps the app\'s word, the platform, the amount and the tier, and marks a test', () => {
    const row = eventRowProps({ type: 'alert', kind: 'cheer', platform: 'twitch', user: 'u', ts: 1, test: true, params: { amount: 500, tier: 'Tier 1' } }, 'cheered', '12:00');
    expect(row).toEqual({ kind: 'cheer', user: 'u', platform: 'twitch', detail: 'cheered on Twitch · Amount: 500 · Tier 1', time: '12:00', test: true });
    expect(eventRowProps({ type: 'alert', kind: 'follow', platform: 'kick', user: 'u', ts: 1, params: { amount: NaN } }, 'followed', 't').detail).toBe('followed on Kick');
  });
});

describe('the load line', () => {
  it('the load line\'s pill follows its status', () => {
    expect(loadPill({ status: 'holding', line: 'x' } as never).tone).toBe('warning');
    expect(loadPill({ status: 'ready', line: 'x' } as never).label).toBe('Ready');
  });
});

describe('at a glance', () => {
  const read = {
    platforms: { answered: true, platforms: { twitch: 'connected', youtube: 'connected', kick: 'disconnected' }, readAt: 1 },
    health: { ok: true, version: 'v', commit: 'c' }, species: { chosen: 'dragon' }, chat: { events: [{ platform: 'twitch' as const, ts: 4 }, { platform: 'kick' as const, ts: 2 }] },
    obs: { state: 'found', sources: ['s'], overlaySources: [{ name: 'Nakama chat', url: 'http://x/overlay/chat', answers: true }] },
  } as never;
  it('shows the facts of a connected read', () => {
    const v = glanceView(read, 'connected', 500, when);
    expect(v.platforms.map((f) => f.value)).toEqual(['connected', 'connected', 'disconnected']);
    expect(v.chatLines.map((f) => f.value)).toEqual(['1', '0', '1']);
    expect(v.chatNote).toContain('(t2)'); expect(v.chatNote).toContain('Up to 500 recent lines');
    expect(v.daemon[0]!.value).toBe('healthy');
    expect(v.obsSources).toEqual([{ id: 'Nakama chat', label: 'Nakama chat', value: 'answers · http://x/overlay/chat' }]);
    expect(v.build.map((f) => f.value)).toEqual(['v', 'c', 'dragon']);
  });
  it.each(['disconnected', 'connecting'] as const)('every last-read fact is unknown while the daemon is %s', (daemon) => {
    const v = glanceView(read, daemon, 500, when);
    const values = [...v.platforms, ...v.chatLines, v.daemon[0]!, ...v.build].map((f) => f.value);
    expect(values.every((x) => x === UNKNOWN)).toBe(true);
    expect(v.obsNote).toBe(UNKNOWN); expect(v.obsSources).toEqual([]);
  });
});

describe('listen', () => {
  const on = { daemon: 'connected' as const, control: { mode: 'on', error: null }, running: true, readAloud: true, playing: 'playing here' };
  it('says where the voice plays only when everything is on, and why not otherwise', () => {
    expect(listenDestination(on)).toEqual({ text: 'playing here' });
    expect(listenDestination({ ...on, readAloud: false })).toEqual({ text: 'read-aloud disabled in persona settings', editor: true });
    expect(listenDestination({ ...on, running: false }).text).toContain('persona is off');
    expect(listenDestination({ ...on, daemon: 'disconnected' }).text).toContain('connection unknown');
    expect(listenDestination({ ...on, control: { mode: 'muted', error: null } }).text).toBe('nowhere — voice muted');
    expect(listenDestination({ ...on, control: { mode: 'on', error: 'x' } }).text).toBe('nowhere — voice unavailable');
  });
});
