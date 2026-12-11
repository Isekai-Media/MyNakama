#!/usr/bin/env node
// Minimal Streamer.bot WebSocket server stand-in for Phase 4 smoke testing.
// Speaks just enough of the SB protocol to make Nakama's SBClient happy:
// Hello → Subscribe ack. Does NOT auto-send chat events — use Nakama's
// "Test message" button or `POST /api/chat/test` to inject events instead.

import { createRequire } from 'node:module';
// Resolve ws through the daemon package since this script lives at repo
// root where pnpm's isolated node_modules can't see it.
const requireFromDaemon = createRequire(
  new URL('../../../packages/daemon/package.json', import.meta.url),
);
const { WebSocketServer } = requireFromDaemon('ws');

const port = Number(process.env.MOCK_SB_PORT ?? 8080);
const wss = new WebSocketServer({ port, host: '127.0.0.1' });

console.log(`[mock-sb] listening on ws://127.0.0.1:${port}/`);

wss.on('connection', (ws) => {
  console.log('[mock-sb] client connected');

  // 1. Send Hello in the real SB v1.0.x shape — capital-R `request`, info
  //    object, no auth challenge in this mock.
  ws.send(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      session: `mock-${Date.now()}`,
      request: 'Hello',
      info: {
        instanceId: 'mock-1',
        name: 'Streamer.bot (mock)',
        version: '0.0.0-mock',
        os: 'mock',
        mode: 'mock',
        source: 'websocketServer',
      },
    }),
  );

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    console.log('[mock-sb] recv:', msg.request, msg.id);
    if (msg.request === 'Subscribe') {
      ws.send(JSON.stringify({ id: msg.id, status: 'ok', events: msg.events }));
    }
  });

  ws.on('close', () => console.log('[mock-sb] client disconnected'));
});

// Kept for ad-hoc scripted scenarios — not called automatically. To inject
// events from Nakama itself, use the Chat tab's "Test message" button or
// `POST http://127.0.0.1:3737/api/chat/test`.
// eslint-disable-next-line no-unused-vars
function sendChat(ws, source, username, message) {
  const evt = {
    timeStamp: new Date().toISOString(),
    event: { source, type: source === 'YouTube' ? 'Message' : 'ChatMessage' },
    data: {
      message: {
        msgId: `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        username,
        displayName: username[0].toUpperCase() + username.slice(1),
        message,
        color: '#9146FF',
      },
    },
  };
  ws.send(JSON.stringify(evt));
  console.log(`[mock-sb] ▶ ${source}: ${username}: ${message}`);
}
