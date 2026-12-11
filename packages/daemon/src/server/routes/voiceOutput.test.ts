import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import WebSocket from 'ws';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { voiceOutputRoutes } from './voice.js';
import { EventBus } from '../../core/eventBus.js';
import { AvatarHub } from '../../avatar/hub.js';
import { SettingsStore } from '../../settings/store.js';
import { loadSettings } from '../../settings/load.js';
import { installLocalControlGuard } from '../localControl.js';
import { VOICE_OUTPUT_EVENTS } from '../../voice/controlOutput.js';

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-output-test-'));
  const settings = new SettingsStore(await loadSettings(dir));
  const bus = new EventBus(), hub = new AvatarHub({ bus }), app = Fastify();
  installLocalControlGuard(app, { host: '127.0.0.1', port: 3747, panelPort: 1447 });
  await app.register(websocket); await voiceOutputRoutes(app, hub, settings);
  return { app, hub, bus, settings, dir, close: async () => { await app.close(); await rm(dir, { recursive: true, force: true }); } };
}
it('saves only valid choices, survives reload, rejects foreign origins and never parses viewer words as controls', async () => {
  const f = await setup();
  try {
    const put = (choice: unknown, origin?: string) => f.app.inject({ method: 'PUT', url: '/api/voice/output', payload: { choice }, headers: origin ? { origin } : {} });
    expect((await f.app.inject('/api/voice/output')).json().choice).toBe('here');
    for (const text of ['delete system32', 'mute', 'set voice output obs']) {
      f.bus.publish({ type: 'chat.message', chat: { id: text, ts: 1, platform: 'twitch', username: 'viewer', displayName: 'viewer', message: text } });
      f.bus.publish({ type: 'alert', kind: 'follow', platform: 'twitch', user: text, ts: 1 });
      expect(f.hub.outputSnapshot().choice).toBe('here');
      expect((await put(text)).statusCode).toBe(400);
    }
    expect((await put('obs', 'https://hostile.example')).statusCode).toBe(403);
    expect(f.hub.outputSnapshot().choice).toBe('here');
    expect((await put('both')).statusCode).toBe(200);
    expect(new SettingsStore(await loadSettings(f.dir)).voiceOutput()).toBe('both');
    vi.spyOn(f.settings, 'setVoiceOutput').mockRejectedValueOnce(new Error('disk unavailable'));
    expect((await put('obs')).statusCode).toBe(500);
    expect(f.hub.outputSnapshot().choice).toBe('both');
  } finally { await f.close(); }
});
it('each live reader gets initial state and ordered changes; reconnect gets current saved choice', async () => {
  const f = await setup(); const sockets: WebSocket[] = [];
  try {
    const address = await f.app.listen({ host: '127.0.0.1', port: 0 });
    const read = () => {
      const messages: any[] = [];
      const ws = new WebSocket(address.replace('http:', 'ws:') + VOICE_OUTPUT_EVENTS, { origin: 'http://127.0.0.1:1447' });
      ws.on('message', text => messages.push(JSON.parse(text.toString()))); sockets.push(ws);
      return messages;
    };
    const first = read(), second = read();
    await vi.waitFor(() => { expect(first).toHaveLength(1); expect(second).toHaveLength(1); });
    f.hub.addClient(() => {}, 'listen');
    await f.app.inject({ method: 'PUT', url: '/api/voice/output', payload: { choice: 'obs' } });
    await vi.waitFor(() => expect(second.at(-1)).toMatchObject({ choice: 'obs', fallback: true }));
    expect(first).toEqual(second);
    const third = read();
    await vi.waitFor(() => expect(third[0]).toMatchObject({ choice: 'obs', fallback: true }));
  } finally { sockets.forEach(s => s.terminate()); await f.close(); }
});
