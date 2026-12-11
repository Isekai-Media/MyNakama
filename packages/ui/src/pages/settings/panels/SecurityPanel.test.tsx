/** Settings → Safety (the security layer, B1): per channel, who may talk to the companion (only the daemon's options
 *  for that channel; alerts are everyone, fixed), a length limit that is never above the cap, a hold-for-review switch,
 *  the defaults in sight, and Reset to defaults. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
import { IgnoredList, SecurityChannelCard, SecurityNoRouteView, SecurityPanelView } from './SecurityPanel.tsx';
import { ADDRESS_LABEL, CHANNEL_COPY, SECURITY_FAILED, SECURITY_SCREEN_WORDS, DISCARD_LABEL, IGNORED_EMPTY, IGNORED_TITLE, NOT_ACTIVE, REASON_WORDS, RELEASE_LABEL, RESET_LABEL, clampLimit, defaultLine, entryStatus, timeLabel, withPolicy } from './securityView.ts';
import { SETTINGS_PANELS } from './registry.ts';
import type { HeldLine, LayerLogEntry, SecurityLogView, SecurityView } from '../../../api/security.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('');
const all = (tree: ReactElement<any>) => elements(tree).map(text).join(' | ');
const buttons = (tree: ReactElement<any>) => elements(tree).filter((n) => n.type === 'button');

const policy = (address: 'everyone' | 'subscribers' | 'streamer', maxChars: number, holdForReview = false) => ({ address, maxChars, holdForReview });
const VIEW: SecurityView = {
  config: { chat: policy('everyone', 500), command: policy('everyone', 500), alert: policy('everyone', 24), mic: policy('everyone', 500) },
  defaults: { chat: policy('everyone', 500), command: policy('everyone', 500), alert: policy('everyone', 24), mic: policy('everyone', 500) },
  options: { chat: ['everyone', 'subscribers', 'streamer'], command: ['everyone', 'subscribers', 'streamer'], alert: ['everyone'], mic: ['everyone', 'streamer'] },
  caps: { chat: 500, command: 500, alert: 24, mic: 500 },
  channels: ['chat', 'command', 'alert', 'mic'],
  active: true,
};
const card = (channel: 'chat' | 'command' | 'alert' | 'mic', onChange = vi.fn()) =>
  SecurityChannelCard({ channel, policy: VIEW.config[channel], fallback: VIEW.defaults[channel], options: VIEW.options[channel], cap: VIEW.caps[channel], busy: false, onChange });

it('the Settings row is there, in plain words', () => {
  const row = SETTINGS_PANELS.find((p) => p.id === 'security');
  expect(row?.title).toBe('Safety');
});

it('each channel offers only the addresses the daemon allows for it', () => {
  const offered = (ch: 'chat' | 'mic') => buttons(card(ch)).filter((b) => b.props['data-address']).map((b) => b.props['data-address']);
  expect(offered('chat')).toEqual(['everyone', 'subscribers', 'streamer']);
  expect(offered('mic')).toEqual(['everyone', 'streamer']);
  const alert = card('alert');
  expect(buttons(alert).filter((b) => b.props['data-address'])).toHaveLength(0);
  expect(all(alert)).toContain(ADDRESS_LABEL.everyone);
});

it('choosing an address saves it for that channel', () => {
  const onChange = vi.fn();
  buttons(card('mic', onChange)).find((b) => b.props['data-address'] === 'streamer')!.props.onClick();
  expect(onChange).toHaveBeenCalledWith({ address: 'streamer' });
});

it('the length limit is never above the cap and never below 1; not a number keeps the current value', () => {
  expect(clampLimit('9999', 500, 300)).toBe(500);
  expect(clampLimit('0', 500, 300)).toBe(1);
  expect(clampLimit('-4', 24, 10)).toBe(1);
  expect(clampLimit('12.7', 24, 10)).toBe(12);
  expect(clampLimit('abc', 500, 300)).toBe(300);
  expect(clampLimit('  ', 500, 300)).toBe(300);
  const onChange = vi.fn();
  const lowered = SecurityChannelCard({ channel: 'alert', policy: policy('everyone', 10), fallback: VIEW.defaults.alert, options: VIEW.options.alert, cap: 24, busy: false, onChange });
  const input = elements(lowered).find((n) => n.type === 'input')!;
  expect(input.props.max).toBe(24);
  expect(input.props.min).toBe(1);
  const field = { value: '9999' };
  input.props.onBlur({ currentTarget: field });
  expect(onChange).toHaveBeenCalledWith({ maxChars: 24 });
  expect(field.value).toBe('24');
  const same = vi.fn();
  const atCap = { value: '700' };
  elements(card('alert', same)).find((n) => n.type === 'input')!.props.onBlur({ currentTarget: atCap });
  expect(same).not.toHaveBeenCalled();
  expect(atCap.value).toBe('24');
});

it('the review switch saves on or off', () => {
  const onChange = vi.fn();
  elements(card('chat', onChange)).find((n) => n.props?.role === 'switch')!.props.onClick();
  expect(onChange).toHaveBeenCalledWith({ holdForReview: true });
});

it('the defaults are in sight, and Reset to defaults resets', () => {
  expect(all(card('alert'))).toContain(defaultLine(VIEW.defaults.alert));
  const onReset = vi.fn();
  const changed = { ...VIEW, config: withPolicy(VIEW.config, 'chat', { address: 'streamer' }) };
  const tree = SecurityPanelView({ view: changed, failed: false, busy: false, onChange: () => {}, onReset });
  const reset = buttons(tree).find((b) => text(b) === RESET_LABEL)!;
  expect(reset.props.disabled).toBe(false);
  reset.props.onClick();
  expect(onReset).toHaveBeenCalledOnce();
  const atDefaults = SecurityPanelView({ view: VIEW, failed: false, busy: false, onChange: () => {}, onReset });
  expect(buttons(atDefaults).find((b) => text(b) === RESET_LABEL)!.props.disabled).toBe(true);
});

it('one channel changed keeps the others', () => {
  const next = withPolicy(VIEW.config, 'chat', { maxChars: 80 });
  expect(next.chat).toEqual({ address: 'everyone', maxChars: 80, holdForReview: false });
  expect(next.mic).toBe(VIEW.config.mic);
});

// ── Step 2: what the companion ignored, the held lines, and the "not switched on" line ──

const AT = Date.UTC(2026, 10, 4, 21, 5);
const dropped: LayerLogEntry = { id: 'L1', at: AT, channel: 'chat', kind: 'drop', reason: 'sender_not_allowed', text: 'hi from a viewer' };
const waiting: HeldLine = { id: 'L2', at: AT + 60_000, channel: 'mic', kind: 'hold', reason: 'held_for_review', text: 'say hello' };
const LOG: SecurityLogView = { active: true, entries: [dropped, waiting], held: [waiting] };
const list = (log = LOG, over: Partial<{ onRelease: (id: string) => void; onDiscard: (id: string) => void }> = {}) =>
  IgnoredList({ log, busy: false, onRelease: over.onRelease ?? (() => {}), onDiscard: over.onDiscard ?? (() => {}), onRefresh: () => {} });

it('while the layer is not composed, one line at the top says the settings are saved but not switched on', () => {
  const off = SecurityPanelView({ view: { ...VIEW, active: false }, failed: false, busy: false, onChange: () => {}, onReset: () => {} });
  const first = elements(off).find((n) => n.type === 'p')!;
  expect(text(first)).toBe(NOT_ACTIVE);
  expect(NOT_ACTIVE).toBe("These settings are saved, but the safety layer isn't switched on in this build yet.");
  const on = SecurityPanelView({ view: VIEW, failed: false, busy: false, onChange: () => {}, onReset: () => {} });
  expect(all(on)).not.toContain(NOT_ACTIVE);
});

it('the list shows each line’s time, channel, reason in plain words and the sanitized text, newest first', () => {
  const tree = list();
  expect(all(tree)).toContain(IGNORED_TITLE);
  const rows = elements(tree).filter((n) => n.props?.['data-entry']);
  expect(rows.map((r) => r.props['data-entry'])).toEqual(['L2', 'L1']);
  const row = all(rows[1]!);
  expect(row).toContain(timeLabel(AT));
  expect(row).toContain(CHANNEL_COPY.chat.label);
  expect(row).toContain(REASON_WORDS.sender_not_allowed);
  expect(row).toContain('hi from a viewer');
  expect(REASON_WORDS.sender_not_allowed).not.toMatch(/_/);
});

it('a held line shows Release and Discard, each for that line; nothing else does', () => {
  const onRelease = vi.fn();
  const onDiscard = vi.fn();
  const tree = list(LOG, { onRelease, onDiscard });
  const acts = buttons(tree).filter((b) => b.props['data-act']);
  expect(acts.map((b) => [b.props['data-act'], b.props['data-id'], text(b)])).toEqual([['release', 'L2', RELEASE_LABEL], ['discard', 'L2', DISCARD_LABEL]]);
  acts[0]!.props.onClick();
  acts[1]!.props.onClick();
  expect(onRelease).toHaveBeenCalledWith('L2');
  expect(onDiscard).toHaveBeenCalledWith('L2');
});

it('an answered hold says what you did, and loses its buttons', () => {
  const released: LayerLogEntry = { ...waiting, resolved: 'released' };
  const tree = list({ active: true, entries: [dropped, released], held: [] });
  expect(buttons(tree).filter((b) => b.props['data-act'])).toHaveLength(0);
  expect(all(tree)).toContain(entryStatus(released));
  expect(entryStatus(released)).not.toBe(entryStatus(waiting));
  expect(entryStatus(dropped)).not.toBe(entryStatus(waiting));
});

it('an empty log says nothing has been set aside', () => {
  expect(all(list({ active: true, entries: [], held: [] }))).toContain(IGNORED_EMPTY);
});

it('every reason the layer can give has plain words', () => {
  for (const reason of ['sender_not_allowed', 'too_long', 'blocked_unsafe', 'bot_sender', 'own_echo', 'duplicate', 'ignored_sender', 'ignored_prefix', 'held_for_review'] as const) {
    expect(REASON_WORDS[reason], reason).toMatch(/^[^_]+$/);
  }
});

// ── A daemon without the security routes (before the composition commit): honest, not an error ──

it('with no security route, the "not switched on" line is first and every control is disabled', () => {
  const tree = SecurityNoRouteView();
  const first = elements(tree).find((n) => n.type === 'p')!;
  expect(text(first)).toBe(NOT_ACTIVE);
  expect(all(tree)).not.toContain(SECURITY_FAILED);
  const controls = elements(tree).filter((n) => n.type === 'button' || n.type === 'input' || n.props?.role === 'switch' || n.props?.role === 'radio');
  expect(controls.length).toBeGreaterThan(0);
  for (const c of controls) expect(c.props.disabled, text(c)).toBe(true);
  for (const ch of ['chat', 'command', 'alert', 'mic'] as const) expect(all(tree)).toContain(CHANNEL_COPY[ch].label);
  expect(all(tree)).toContain(SECURITY_SCREEN_WORDS.inactive_no_route);
});

it('the screen words name each state; the error line stays the error line', () => {
  expect(SECURITY_SCREEN_WORDS.inactive_no_route).not.toBe(SECURITY_FAILED);
  expect(SECURITY_SCREEN_WORDS.error).toBe(SECURITY_FAILED);
});
