/**
 * client - the Streamer.bot handshake and the Subscribe request, pinned against a fake socket.
 *
 * N1 pins 1 and 2a, each on its assertion:
 *
 *   1. The handshake (`client.ts:307-330`). `handleHello` sends Authenticate and Subscribe,
 *      then marks `connected` in the same tick, before Streamer.bot has answered either one.
 *      An error reply to Authenticate or Subscribe goes to `resolvePending`, which finds no
 *      pending DoAction and drops it. The client stays `connected`, with `lastError` cleared.
 *   2a. The Kick subscription (`client.ts:36`) asks for `GiftedSubscriptions` and `Host`.
 *      Neither is a Streamer.bot Kick event, and the real resub and gift names are missing.
 *
 * FIXTURES ARE DOC-SHAPED, TO BE REPLACED BY THE OWNER'S FIRST LIVE CAPTURE (Streamer.bot 1.0.7).
 * Sources, fetched raw on 2026-09-23:
 *   - Hello, Authenticate and the auth hash:
 *     https://raw.githubusercontent.com/Streamerbot/docs/main/streamerbot/3.api/4.websocket/0.guide/4.authentication.md
 *     (the `authentication` object sits at the top level of Hello, next to `info`)
 *   - Subscribe request and its `{ status, id, events }` response, and the base
 *     `{ status: "ok" | "error", id }` response:
 *     https://raw.githubusercontent.com/Streamerbot/docs/main/streamerbot/3.api/4.websocket/3.requests.md
 *   - Kick event names: the WebSocket events index, https://docs.streamer.bot/api/websocket/events
 *     (Kick section), with the per-event pages titled `Kick.Resubscription`, `Kick.GiftSubscription`
 *     and `Kick.MassGiftSubscription` under https://docs.streamer.bot/api/websocket/events/kick/
 *   - [INFERRED] The error reply's `error` text. The docs give only `status: "error"`, so the
 *     wording is a placeholder that no assertion reads.
 *
 * Every value is a placeholder: no real name, channel, id, salt or password.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { SbClient } from './client.js';
import { EventBus } from '../../core/eventBus.js';

vi.mock('../../core/logger.js', () => ({
  logger: { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} },
}));

vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  class FakeSbSocket extends EventEmitter {
    static OPEN = 1;
    static instances: FakeSbSocket[] = [];
    readyState = 0;
    sent: Array<Record<string, unknown>> = [];
    constructor(public url: string) {
      super();
      FakeSbSocket.instances.push(this);
    }
    send(data: string): void {
      this.sent.push(JSON.parse(data) as Record<string, unknown>);
    }
    close(): void {
      this.readyState = 3;
    }
  }
  return { default: FakeSbSocket };
});

interface FakeSocket {
  readyState: number;
  sent: Array<Record<string, unknown>>;
  emit(event: string, ...args: unknown[]): boolean;
}
const FakeWs = WebSocket as unknown as { instances: FakeSocket[] };

/** Streamer.bot's own Kick event names, from the WebSocket events index (1.0.7 docs). */
const DOC_KICK_EVENTS = [
  'BroadcasterAuthenticated', 'BroadcasterChatConnected', 'BroadcasterChatDisconnected',
  'ChannelUpdate', 'ChatMessage', 'FirstWords', 'Follow', 'GiftSubscription', 'KicksGifted',
  'MassGiftSubscription', 'PresentViewers', 'Resubscription', 'RewardRedemption',
  'SevenTVEmoteAdded', 'SevenTVEmoteRemoved', 'StreamOffline', 'StreamOnline', 'Subscription',
  'UserBanned', 'UserTimedOut', 'ViewerCountUpdate',
];

const PLACEHOLDER_PASSWORD = 'placeholder-password';

const HELLO_INFO = {
  instanceId: '00000000-0000-0000-0000-000000000000',
  name: 'Streamer.bot',
  version: '1.0.7',
  os: 'windows',
  osVersion: '10.0.0',
  mode: 'ui',
  darkMode: true,
  source: 'websocketServer',
};
const HELLO_NO_AUTH = {
  timestamp: '2026-01-01T00:00:00.0000000+00:00',
  session: '00000000000000000000000000000000',
  request: 'Hello',
  info: HELLO_INFO,
};
const HELLO_WITH_AUTH = {
  ...HELLO_NO_AUTH,
  authentication: { salt: 'cGxhY2Vob2xkZXItc2FsdA==', challenge: 'cGxhY2Vob2xkZXItY2hhbGxlbmdl' },
};

let client: SbClient;

function makeClient(password: string): { client: SbClient; sock: FakeSocket } {
  client = new SbClient({
    url: 'ws://127.0.0.1:1/',
    password,
    reconnectIntervalMs: 1000,
    onChat: () => {},
    bus: new EventBus(),
  });
  client.start();
  const sock = FakeWs.instances[FakeWs.instances.length - 1]!;
  sock.readyState = 1;
  sock.emit('open');
  return { client, sock };
}

/** Deliver one server frame and let the async hello handler run. */
async function serverSends(sock: FakeSocket, frame: unknown): Promise<void> {
  sock.emit('message', Buffer.from(JSON.stringify(frame), 'utf-8'));
  await Promise.resolve();
  await Promise.resolve();
}

function lastRequest(sock: FakeSocket, request: string): Record<string, unknown> | undefined {
  return [...sock.sent].reverse().find((f) => f.request === request);
}

beforeEach(() => {
  FakeWs.instances.length = 0;
});
afterEach(() => {
  client?.stop();
});

describe('handshake with auth - connected only after Streamer.bot accepts the Authenticate (RED)', () => {
  it('is not connected while the Authenticate reply is still pending', async () => {
    const { client, sock } = makeClient(PLACEHOLDER_PASSWORD);
    await serverSends(sock, HELLO_WITH_AUTH);
    expect(lastRequest(sock, 'Authenticate')).toBeDefined();
    expect(client.connected).toBe(false);
  });

  it('an error reply to Authenticate leaves it not connected, with lastError set', async () => {
    const { client, sock } = makeClient(PLACEHOLDER_PASSWORD);
    await serverSends(sock, HELLO_WITH_AUTH);
    const auth = lastRequest(sock, 'Authenticate');
    await serverSends(sock, { id: auth?.id, status: 'error', error: 'placeholder auth failure' });
    expect(client.connected).toBe(false);
    expect(client.lastErrorMessage).toBeTruthy();
  });

  it('connects once Authenticate and Subscribe are both answered ok (GREEN, must stay green)', async () => {
    const { client, sock } = makeClient(PLACEHOLDER_PASSWORD);
    await serverSends(sock, HELLO_WITH_AUTH);
    const auth = lastRequest(sock, 'Authenticate');
    await serverSends(sock, { id: auth?.id, status: 'ok' });
    const sub = lastRequest(sock, 'Subscribe');
    expect(sub).toBeDefined();
    await serverSends(sock, { id: sub?.id, status: 'ok', events: sub?.events });
    expect(client.connected).toBe(true);
    expect(client.lastErrorMessage).toBeUndefined();
  });
});

describe('handshake without auth - connected only after the Subscribe reply is ok (RED)', () => {
  it('is not connected while the Subscribe reply is still pending', async () => {
    const { client, sock } = makeClient('');
    await serverSends(sock, HELLO_NO_AUTH);
    expect(lastRequest(sock, 'Subscribe')).toBeDefined();
    expect(client.connected).toBe(false);
  });

  it('an error reply to Subscribe leaves it not connected, with lastError set', async () => {
    const { client, sock } = makeClient('');
    await serverSends(sock, HELLO_NO_AUTH);
    const sub = lastRequest(sock, 'Subscribe');
    await serverSends(sock, { id: sub?.id, status: 'error', error: 'placeholder subscribe failure' });
    expect(client.connected).toBe(false);
    expect(client.lastErrorMessage).toBeTruthy();
  });

  it('connects after the Subscribe reply is ok (GREEN, must stay green)', async () => {
    const { client, sock } = makeClient('');
    await serverSends(sock, HELLO_NO_AUTH);
    const sub = lastRequest(sock, 'Subscribe');
    await serverSends(sock, { id: sub?.id, status: 'ok', events: sub?.events });
    expect(client.connected).toBe(true);
  });
});

describe('the Kick subscription uses Streamer.bot\'s real event names (RED)', () => {
  async function kickSubscription(): Promise<string[]> {
    const { sock } = makeClient('');
    await serverSends(sock, HELLO_NO_AUTH);
    const events = lastRequest(sock, 'Subscribe')?.events as Record<string, string[]> | undefined;
    return events?.Kick ?? [];
  }

  it('asks for no Kick event Streamer.bot does not have (no GiftedSubscriptions, no Host)', async () => {
    const kick = await kickSubscription();
    expect(kick.filter((name) => !DOC_KICK_EVENTS.includes(name))).toEqual([]);
  });

  it('asks for the Kick resub and gift events by their real names', async () => {
    const kick = await kickSubscription();
    expect(kick).toEqual(expect.arrayContaining(['Resubscription', 'GiftSubscription', 'MassGiftSubscription']));
  });
});

describe('the two alert events added on 2026-11-05 are subscribed', () => {
  it('asks for YouTube MemberMileStone and Kick KicksGifted by the names on this install\'s GetEvents', async () => {
    const { sock } = makeClient('');
    await serverSends(sock, HELLO_NO_AUTH);
    const events = lastRequest(sock, 'Subscribe')?.events as Record<string, string[]>;
    expect(events.YouTube).toContain('MemberMileStone');
    expect(events.Kick).toContain('KicksGifted');
  });
});

describe('readBroadcaster - a read of the platforms, never a send', () => {
  it('sends one GetBroadcaster frame carrying nothing but its id, and returns the answer', async () => {
    const { client, sock } = makeClient('');
    sock.readyState = 1;
    const reading = client.readBroadcaster(1000);
    const frame = lastRequest(sock, 'GetBroadcaster');
    expect(Object.keys(frame ?? {}).sort()).toEqual(['id', 'request']);
    expect(sock.sent.filter((f) => f.request === 'DoAction' || f.request === 'SendMessage')).toEqual([]);
    await serverSends(sock, { id: frame?.id, status: 'ok', connected: ['kick'], disconnected: [] });
    await expect(reading).resolves.toMatchObject({ ok: true, data: { connected: ['kick'] } });
  });

  it('answers not_connected without sending when the socket is down', async () => {
    const { client, sock } = makeClient('');
    sock.readyState = 3;
    await expect(client.readBroadcaster(1000)).resolves.toEqual({ ok: false, error: 'not_connected' });
    expect(lastRequest(sock, 'GetBroadcaster')).toBeUndefined();
  });

  describe('with a silent Streamer.bot', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('gives up at the timeout it was given, not the longer action timeout', async () => {
      const { client } = makeClient('');
      let settled: unknown;
      void client.readBroadcaster(1000).then((r) => { settled = r; });
      await vi.advanceTimersByTimeAsync(999);
      expect(settled).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      // Every request marks its own timeout since 2026-11-28: no answer is not a failure.
      expect(settled).toEqual({ ok: false, error: 'no_response_timeout', timedOut: true });
    });
  });
});

describe('readActions - moderation discovery only', () => {
  it('waits for the handshake and sends only GetActions, then preserves the response for filtering', async () => {
    const { client, sock } = makeClient('');
    await expect(client.readActions()).resolves.toMatchObject({ ok: false });
    expect(lastRequest(sock, 'GetActions')).toBeUndefined();
    await serverSends(sock, HELLO_NO_AUTH);
    await serverSends(sock, { id: lastRequest(sock, 'Subscribe')?.id, status: 'ok' });
    const reading = client.readActions();
    const frame = lastRequest(sock, 'GetActions');
    expect(Object.keys(frame ?? {}).sort()).toEqual(['id', 'request']);
    const actions = [{ name: 'Nakama Kick Timeout', enabled: true }];
    await serverSends(sock, { id: frame?.id, status: 'ok', actions });
    await expect(reading).resolves.toMatchObject({ ok: true, data: { actions } });
    expect(sock.sent.filter(f => f.request === 'DoAction')).toEqual([]);
  });
});
