import { describe, expect, it } from 'vitest';
import { chatOverlayOptions, visibleChat, withCssTiming } from './chatOverlayOptions.ts';
import type { ChatEvent } from '../api/events.ts';

const options = (query = '') => chatOverlayOptions(new URLSearchParams(query));
const line = (id: string, ts: number, platform: ChatEvent['platform'] = 'twitch'): ChatEvent =>
  ({ id, ts, platform, username: 'viewer', displayName: 'Viewer', message: 'hello' });

describe('overlay URL and lifetime contract', () => {
  it('dims older kept rows by position, and lets a source turn the ramp off', () => {
    const events = [line('1', 0), line('2', 1), line('3', 2)];
    expect(visibleChat(events, options(), 1e9).map(row => row.opacity)).toEqual([0.8, 0.9, 1]);
    expect(visibleChat(events, options('age=0'), 1e9).every(row => row.opacity === 1)).toBe(true);
    expect(visibleChat([line('1', 0)], options(), 1e9)[0]?.opacity).toBe(1);
  });
  it('bounds saved surface controls and allows per-source overrides', () => {
    const parsed = chatOverlayOptions(new URLSearchParams('opacity=0.3&feather=18&age=0'), 700, { surfaceOpacity: 0.8, feather: 80 });
    expect(parsed.style).toMatchObject({ '--chat-surface-opacity': '0.3', '--chat-edge-feather': '18px', '--chat-fade-by-age': '0' });
  });
  it('applies saved controls, and keeps old history until the line limit in keep mode', () => {
    const saved = { mode: 'keep' as const, hold: 12, fade: 4, lines: 2, fontSize: 30, showPlatform: false };
    const parsed = chatOverlayOptions(new URLSearchParams(), 400, saved);
    expect(parsed).toMatchObject({ mode: 'keep', showPlatform: false, maxLines: 2 });
    expect(parsed.style['--chat-size']).toBe('30px');
    expect(visibleChat([line('1', 1000), line('2', 2000), line('3', 3000)], parsed, 1e9).map(x => x.event.id)).toEqual(['2', '3']);
  });
  it('gives URL overrides precedence over saved settings and responds to mode changes', () => {
    const saved = { mode: 'keep' as const, hold: 60, fade: 20, lines: 2, fontSize: 30, showPlatform: false };
    const parsed = chatOverlayOptions(new URLSearchParams('mode=fade&hold=12&fade=4&lines=8&size=24&marks=1'), 700, saved);
    expect(parsed).toMatchObject({ mode: 'fade', lifetime: 12, fade: 4, maxLines: 8, showPlatform: true });
    expect(parsed.style['--chat-size']).toBe('24px');
    expect(visibleChat([line('1', 1000)], parsed, 14000)[0]?.opacity).toBe(0.75);
    expect(visibleChat([line('1', 1000)], parsed, 17000)).toEqual([]);
    expect(chatOverlayOptions(new URLSearchParams('lifetime=0'), 700, saved).mode).toBe('keep');
  });
  it.each([400, 700, 1920])('uses the same configurable reader at viewport width %i', width => {
    const parsed = chatOverlayOptions(new URLSearchParams('size=28&lines=3&fade=2'), width);
    expect(parsed.style['--chat-size']).toBe('28px');
    expect(parsed.maxLines).toBe(3);
    expect(parsed.fade).toBe(2);
    expect(parsed.style.width).toBeUndefined();
    expect(parsed.style.height).toBeUndefined();
  });
  it('reads CSS timing and line limits, falling back for malformed overrides', () => {
    const values: Record<string, string> = { '--chat-hold-ms': '5000', '--chat-fade-ms': '1000', '--chat-max-messages': '3' };
    expect(withCssTiming(options(), { getPropertyValue: key => values[key] ?? '' })).toMatchObject({ lifetime: 5, fade: 1, maxLines: 3 });
    expect(withCssTiming(options(), { getPropertyValue: () => 'broken' })).toMatchObject({ lifetime: 12, fade: 4, maxLines: 8 });
  });
  it('defaults to merged on-picture chat, with a persistent monitor view', () => {
    expect(options().platform).toBe('all');
    expect(options().style['--chat-size']).toBe('38px');
    expect(chatOverlayOptions(new URLSearchParams(), 499).style['--chat-size']).toBe('35px');
    expect(chatOverlayOptions(new URLSearchParams(), 500).style['--chat-size']).toBe('38px');
    expect(options()).toMatchObject({ mode: 'keep', lifetime: 12, fadeByAge: true });
    expect(options('view=all').lifetime).toBe(0);
  });
  it('keeps Twitch one flag away and limits after filtering and sorting', () => {
    const events = [line('3', 3000), line('1', 1000), line('4', 4000, 'kick'), line('2', 2000)];
    expect(visibleChat(events, options('platform=twitch&lines=2&lifetime=0'), 5000).map(x => x.event.id)).toEqual(['2', '3']);
  });
  it('holds, fades uniformly and removes expired messages', () => {
    const events = [line('1', 1000)];
    expect(visibleChat(events, options('mode=fade'), 13000)[0]?.opacity).toBe(1);
    expect(visibleChat(events, options('mode=fade'), 15000)[0]?.opacity).toBe(0.5);
    expect(visibleChat(events, options('mode=fade'), 17000)).toEqual([]);
  });
  it('supports immediate removal without fade and indefinite lifetime', () => {
    expect(visibleChat([line('1', 1000)], options('mode=fade&fade=0'), 13000)).toEqual([]);
    expect(visibleChat([line('1', 1000)], options('lifetime=0'), 1e9)[0]?.opacity).toBe(1);
  });
  it('rejects malformed values and clamps resource limits', () => {
    const parsed = options('lines=999999&size=NaN&lifetime=-1&fade=Infinity&platform=evil&theme=evil');
    expect(parsed.maxLines).toBe(500);
    expect(parsed.lifetime).toBe(0);
    expect(parsed.fade).toBe(4);
    expect(parsed.platform).toBe('all');
    expect(parsed.theme).toBe('dark');
    expect(parsed.style['--chat-size']).toBe('38px');
  });
  it('accepts safe style parameters without URLs or CSS declarations', () => {
    const parsed = options('theme=light&size=22&font=Segoe%20UI&text=%23abcdef&name=%23123456&accent=%23abc&background=transparent');
    expect(parsed.theme).toBe('light');
    expect(parsed.style).toMatchObject({ '--chat-size': '22px', '--chat-font': 'Segoe UI', '--chat-text': '#abcdef', '--chat-background': 'transparent' });
    expect(options('font=url(https://evil)&text=red;background:url(x)').style['--chat-font']).toBeUndefined();
    expect(options('text=red;background:url(x)').style['--chat-text']).toBeUndefined();
  });
});
