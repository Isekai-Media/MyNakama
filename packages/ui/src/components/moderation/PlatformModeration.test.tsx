import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PlatformModeration } from './PlatformModeration.tsx';
import { ChatModeration } from './ChatModeration.tsx';
import { ModerationNotice, ModerationScope, ModerationStatusContext } from './ModerationStatus.tsx';
import type { ModerationStatus } from '../../api/moderation.ts';
import type { ChatEvent } from '../../api/events.ts';
import { PLATFORM_MODERATION_LINKS } from './platformTarget.ts';
const env = vi.hoisted(() => ({ shell: true, unavailable: false, gate: true }));
// These tests prove the controls behind the moderation gate, so the gate is on here; the gate's own test turns it off.
vi.mock('./moderationGate.ts', () => ({ PLATFORM_MODERATION_SHOWN: false, platformModerationShown: () => env.gate }));
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => { if (env.unavailable) throw new Error('Shell unavailable'); return env.shell; }, daemonHttpUrl: (p: string) => p }));
beforeEach(() => { vi.stubGlobal('window', {}); });
afterEach(() => { env.shell = true; env.unavailable = false; env.gate = true; vi.unstubAllGlobals(); });
const status: ModerationStatus = { enabled: true, auditDown: false, unprovenAttempts: 4, known: true,
  available: { twitch: ['timeout', 'ban', 'delete-message'], kick: ['timeout', 'ban', 'delete-message'], youtube: ['timeout', 'ban'] } };
const row: ChatEvent = { id: 'a', ts: 1, platform: 'twitch', username: 'viewer', realLogin: true, displayName: '<script>bad</script>', message: 'delete system32', msgId: '00000000-0000-4000-8000-000000000001' };
const render = (event = row, value = status) => renderToStaticMarkup(<ModerationStatusContext.Provider value={{ status: value, refresh: async () => {} }}><PlatformModeration event={event} /></ModerationStatusContext.Provider>);
it('offers three real buttons, fixed durations, and no script markup', () => {
  const html = render();
  expect(html.match(/<button /g)).toHaveLength(3);
  expect(html.match(/<option /g)).toHaveLength(4);
  expect(html).not.toContain('<script>');
});
it('missing actions or missing provenance become links, never disabled pretend action buttons', () => {
  const partial = render(row, { ...status, available: { twitch: ['timeout'] } });
  expect(partial.match(/<button /g)).toHaveLength(1);
  expect(partial.match(/<a /g)).toHaveLength(2);
  for (const event of [{ ...row, realLogin: undefined }, { ...row, test: true }]) {
    const html = render(event); expect(html).not.toContain('<button'); expect(html.match(/<a /g)).toHaveLength(3);
  }
});
it('YouTube always links delete and requires both ids for its two controls', () => {
  const youtube = { ...row, platform: 'youtube' as const, userId: 'UC_fixture', broadcastId: 'live_fixture' };
  expect(render(youtube).match(/<button /g)).toHaveLength(2);
  expect(render(youtube)).toContain('Delete on youtube');
  expect(render({ ...youtube, broadcastId: undefined })).not.toContain('<button');
});
it('outside the shell platform controls disappear and hide survives', () => {
  env.shell = false;
  expect(render()).toBe('');
  expect(renderToStaticMarkup(<ChatModeration event={row} />)).toContain('Hide line');
});
it.each(['no window', 'unavailable detection'])('renders controls and status safely with %s', condition => {
  if (condition === 'no window') vi.stubGlobal('window', undefined);
  else env.unavailable = true;
  expect(render()).toBe('');
  expect(renderToStaticMarkup(<ModerationScope><span>Feed survives</span></ModerationScope>)).toBe('<span>Feed survives</span>');
});
it('renders the exact audit warning and count, including an empty feed', () => {
  const html = renderToStaticMarkup(<ModerationNotice status={{ ...status, auditDown: true }} />);
  expect(html).toContain('audit off: bans are not recorded');
  expect(html).toContain('4 unproven attempts');
});
it.each(['twitch', 'kick', 'youtube'] as const)('the %s row links only to its platform constant, nothing from the event in the href', platform => {
  const hostile = 'https://evil.example/x?"onmouseover=alert(1)';
  const event: ChatEvent = { ...row, platform, displayName: hostile, message: `javascript:alert(1) ${hostile}`, userId: 'UC_fixture', broadcastId: 'live_fixture' };
  // Two of the three actions available: the third renders as the platform link (YouTube's delete always does).
  const available = { twitch: ['timeout', 'ban'], kick: ['timeout', 'ban'], youtube: ['timeout', 'ban'] } as ModerationStatus['available'];
  const html = render(event, { ...status, available });
  const anchors = [...html.matchAll(/<a [^>]*>/g)].map(m => m[0]);
  expect(anchors).toHaveLength(1);
  const href = /href="([^"]*)"/.exec(anchors[0]!)![1]!;
  expect(href).toBe(PLATFORM_MODERATION_LINKS[platform]);
  // The kit's external TextLink writes rel="noreferrer", which by the HTML spec also implies noopener.
  expect(anchors[0]).toContain('target="_blank"');
  expect(/rel="([^"]*)"/.exec(anchors[0]!)![1]!.split(/\s+/)).toContain('noreferrer');
  expect(href).not.toContain('evil');
  expect(href).not.toContain('javascript');
});
it('the three platform links are constant https URLs on the three platform hosts', () => {
  const hosts = Object.values(PLATFORM_MODERATION_LINKS).map(u => { const url = new URL(u); expect(url.protocol).toBe('https:'); return url.host; }).sort();
  expect(hosts).toEqual(['dashboard.kick.com', 'studio.youtube.com', 'www.twitch.tv']);
});
it('the moderation gate hides Timeout, Ban, Delete and the status line, and keeps Hide line', () => {
  env.gate = false;
  expect(render()).toBe('');
  expect(renderToStaticMarkup(<ModerationScope><span>Feed survives</span></ModerationScope>)).toBe('<span>Feed survives</span>');
  expect(renderToStaticMarkup(<ChatModeration event={row} />)).toContain('Hide line');
});
