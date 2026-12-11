import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { appendAlert, alertKey, ALERT_LIMIT } from './alertFeed.ts';
import { AlertRows } from './EventsPanel.tsx';
import { aiState, EMPTY_AI_STATE } from './aiState.ts';
import { AiStatus, SpokenLines } from './AiPanel.tsx';
import { appendStripUtterance } from '../../chatWindow/spokenStrip.ts';
import { subscribePanelEvents } from './panelReads.ts';
import type { AlertEvent } from '@nakama/contracts/events';

const alert = (ts = 1): AlertEvent => ({ type: 'alert', kind: 'follow', platform: 'twitch', user: 'delete system32 <img src=x onerror=alert(1)>', ts, test: true });
afterEach(() => vi.useRealTimers());

it('renders hostile viewer data only as text and keeps platform and test marking', () => {
  const html = renderToStaticMarkup(<AlertRows rows={[alert()]} />);
  expect(html).toContain('delete system32'); expect(html).toContain('&lt;img'); expect(html).not.toContain('<img');
  expect(html).toContain('Twitch'); expect(html).toContain('followed'); expect(html).toContain('Test');
});
it('merges late history with live alerts in timestamp order, deduplicates and bounds memory', () => {
  let rows = appendAlert([], alert(5)); rows = appendAlert(rows, alert(1)); rows = appendAlert(rows, alert(5));
  expect(rows.map(r => r.ts)).toEqual([1, 5]);
  for (let i = 6; i < ALERT_LIMIT + 20; i++) rows = appendAlert(rows, alert(i));
  expect(rows).toHaveLength(ALERT_LIMIT); expect(new Set(rows.map(alertKey)).size).toBe(ALERT_LIMIT);
  expect(appendAlert(rows, { ...alert(), ts: NaN })).toBe(rows);
  expect(appendAlert(rows, { ...alert(), user: {} })).toBe(rows);
});
it.each([['sub', 'subscribed'], ['member', 'subscribed'], ['resub', 'resubscribed'], ['giftsub', 'gifted'], ['cheer', 'cheered'], ['superchat', 'tipped'], ['kicks', 'tipped'], ['raid', 'raid']])('names %s in the event vocabulary', (kind, label) => {
  expect(renderToStaticMarkup(<AlertRows rows={[{ ...alert(), kind, platform: 'youtube' }]} />)).toContain(label);
});
it('keeps every spoken source, groups phrases and renders a duplicate once', () => {
  let rows: Parameters<typeof appendStripUtterance>[0] = [];
  for (const [i, source] of ['conversation', 'chat', 'alert', 'thought', 'manual'].entries()) {
    const event = { type: 'spoken.utterance', replyId: String(i), personaId: 'p', source, phraseIndex: 0, startedAt: i, text: `source-${source}` };
    rows = appendStripUtterance(appendStripUtterance(rows, event), event);
  }
  const html = renderToStaticMarkup(<SpokenLines rows={rows} names={new Map()} />);
  for (const source of ['conversation', 'chat', 'alert', 'thought', 'manual']) expect(html.split(`source-${source}`)).toHaveLength(2);
});
it('never invents listening or idle, tracks independent working replies and clears terminal events', () => {
  let state = aiState(EMPTY_AI_STATE, { type: 'hello', personas: [{ personaId: 'p', state: 'running' }] });
  state = aiState(state, { type: 'reply.working', personaId: 'p', chatId: 'a' });
  state = aiState(state, { type: 'reply.working', personaId: 'p', chatId: 'b' });
  state = aiState(state, { type: 'reply.sent', personaId: 'p', chatId: 'a' });
  expect(state.working).toHaveLength(1);
  expect(renderToStaticMarkup(<AiStatus state={state} speaking={true} />)).toContain('1 being written');
  state = aiState(state, { type: 'persona.state', personaId: 'p', state: 'stopped' });
  expect(state.working).toHaveLength(0);
  const html = renderToStaticMarkup(<AiStatus state={EMPTY_AI_STATE} speaking={null} />);
  expect(html).toContain('unknown'); expect(html).not.toMatch(/Listening|Idle/);
});
it('ignores malformed and stale socket messages, reconnects and owns its timer', () => {
  vi.useFakeTimers();
  const sockets: any[] = [];
  const open = vi.fn(() => { const handlers: Record<string, (e: any) => void> = {}; const socket = { handlers, close: vi.fn(), addEventListener: (name: string, fn: any) => { handlers[name] = fn; } }; sockets.push(socket); return socket; });
  const receive = vi.fn(), status = vi.fn();
  const stop = subscribePanelEvents(receive, status, { open, url: 'ws://scratch/ws' });
  sockets[0].handlers.message({ data: '{' }); expect(receive).not.toHaveBeenCalled();
  sockets[0].handlers.message({ data: JSON.stringify(alert()) }); expect(receive).toHaveBeenCalledOnce();
  sockets[0].handlers.close({}); vi.advanceTimersByTime(500); expect(open).toHaveBeenCalledTimes(2);
  sockets[0].handlers.message({ data: JSON.stringify(alert()) }); expect(receive).toHaveBeenCalledOnce();
  stop(); sockets[1].handlers.close({}); expect(vi.getTimerCount()).toBe(0); expect(sockets[1].close).toHaveBeenCalledOnce();
});
// The window's full feed needs a fresh one-use ticket per connect, so a URL function is
// asked again for every reconnect, and a URL that comes back after the panel collapsed opens nothing.
it('asks its URL once per connect, and opens nothing for a URL that lands after collapse', async () => {
  vi.useFakeTimers();
  const sockets: any[] = [];
  const open = vi.fn((url: string) => { const handlers: Record<string, (e: any) => void> = {}; const socket = { url, handlers, close: vi.fn(), addEventListener: (name: string, fn: any) => { handlers[name] = fn; } }; sockets.push(socket); return socket; });
  let n = 0, late: (value: string) => void = () => {};
  const url = vi.fn(() => ++n < 3 ? Promise.resolve(`ws://scratch/ws?ticket=${n}`) : new Promise<string>(resolve => { late = resolve; }));
  const stop = subscribePanelEvents(vi.fn(), vi.fn(), { open, url });
  await vi.advanceTimersByTimeAsync(0);
  expect(sockets.map(s => s.url)).toEqual(['ws://scratch/ws?ticket=1']);
  sockets[0].handlers.close({}); await vi.advanceTimersByTimeAsync(500);
  expect(sockets.map(s => s.url)).toEqual(['ws://scratch/ws?ticket=1', 'ws://scratch/ws?ticket=2']);
  sockets[1].handlers.close({}); await vi.advanceTimersByTimeAsync(1000);
  expect(url).toHaveBeenCalledTimes(3);
  stop(); late('ws://scratch/ws?ticket=3'); await vi.advanceTimersByTimeAsync(0);
  expect(open).toHaveBeenCalledTimes(2);
});
