/**
 * The Streamer.bot door of the composed security layer: the client is handed the factory's deps (`composeSecurityLayer`,
 * as `index.ts` hands them), so an alert is checked against the settings store's `securityLayer()` read live, and a hold
 * parks in the same one log the Safety routes read. `ws` is mocked here (a fake socket), so this file builds no server.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';

vi.mock('../core/logger.js', () => ({ logger: { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} } }));
vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  class FakeSbSocket extends EventEmitter {
    static instances: FakeSbSocket[] = [];
    readyState = 0;
    constructor(public url: string) { super(); FakeSbSocket.instances.push(this); }
    send(): void {}
    close(): void { this.readyState = 3; }
  }
  return { default: FakeSbSocket };
});

import { SbClient } from '../stream/streamerBot/client.js';
import { EventBus } from '../core/eventBus.js';
import { SettingsStore } from '../settings/store.js';
import { defaultSettings } from '../settings/defaults.js';
import { composeSecurityLayer } from './securityLayer.js';

const FakeWs = WebSocket as unknown as { instances: Array<{ readyState: number; emit(e: string, ...a: unknown[]): boolean }> };

let root: string;
let client: SbClient | undefined;
beforeEach(() => { FakeWs.instances.length = 0; });
afterEach(async () => {
  client?.stop();
  if (root) await rm(root, { recursive: true, force: true });
});

async function start() {
  root = await mkdtemp(join(tmpdir(), 'nakama-layer-alerts-'));
  const store = new SettingsStore({ ...defaultSettings(), dataDir: root } as never);
  const layer = composeSecurityLayer(store);
  const onAlert = vi.fn();
  client = new SbClient({ url: 'ws://127.0.0.1:1/', password: '', reconnectIntervalMs: 1000, onChat: () => {}, onAlert, bus: new EventBus(), security: layer });
  client.start();
  const sock = FakeWs.instances.at(-1)!;
  sock.readyState = 1;
  sock.emit('open');
  const send = (tier = '1000') => sock.emit('message', Buffer.from(JSON.stringify({ event: { source: 'Twitch', type: 'Sub' }, data: { user: { name: 'Viewer42' }, tier } })));
  return { store, layer, onAlert, send };
}

it('(a) an alert follows the saved config live: a lower cap drops the next one, hold parks the one after', async () => {
  const r = await start();
  r.send();
  expect(r.onAlert).toHaveBeenCalledTimes(1);

  await r.store.setSecurity({ alert: { maxChars: 3 } });
  r.send('Gold Tier');
  expect(r.onAlert).toHaveBeenCalledTimes(1);
  expect(r.layer.log.list().map((e) => [e.channel, e.kind, e.reason])).toEqual([['alert', 'drop', 'too_long']]);

  await r.store.setSecurity({ alert: { holdForReview: true } });
  r.send();
  expect(r.onAlert).toHaveBeenCalledTimes(1);
  const [held] = r.layer.log.held();
  expect(held).toMatchObject({ channel: 'alert', reason: 'held_for_review' });
  expect(r.layer.log.release(held!.id)).toBe(true);
  expect(r.layer.log.release(held!.id)).toBe(false);
  expect(r.onAlert).toHaveBeenCalledTimes(2);
});
