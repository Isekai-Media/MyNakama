import { createHash, randomUUID } from 'node:crypto';
import WebSocket, { type RawData } from 'ws';
import { logger } from '../../core/logger.js';
import type { EventBus } from '../../core/eventBus.js';
import type { ChatEvent } from '../chat/types.js';
import type { AlertEvent } from '../../core/events.js';
import { parseChatEvent, parseStreamSignal, STREAM_EVENT_NAMES, type StreamSignal } from './parser.js';
import { parseAlertEvent } from './alertParser.js';
import { sendBotReply, type SentReply } from './botReply.js';
import { OwnLineMemory } from './ownLines.js';
import { gateAlert } from '../../security/layer/alerts.js';
import { DEFAULT_SECURITY_LAYER_CONFIG } from '../../security/layer/contract.js';
import { SecurityLayerLog, type SecurityLayerDeps } from '../../security/layer/log.js';
import type {
  SbAuthChallenge,
  SbDoActionRequest,
  SbEventMessage,
  SbHelloMessage,
  SbInbound,
  SbResponse,
  SbSubscribeRequest,
} from './types.js';

interface SbClientOptions {
  url: string;
  /** Empty string = no auth. */
  password: string;
  reconnectIntervalMs: number;
  /** Caller sink for normalised chat events. Nakama's own replies echoing back never reach it (`ownLines.ts`). */
  onChat: (event: ChatEvent) => void;
  /** Caller sink for stream alerts (follow/sub/raid/…). */
  onAlert?: (event: AlertEvent) => void;
  /** Caller sink for a stream going live or ending on one platform (the session tracker). */
  onStream?: (signal: StreamSignal) => void;
  bus: EventBus;
  /** The security layer every parsed alert passes before `onAlert`. Omitted = the default config
   *  (today's behaviour) and a private log. */
  security?: SecurityLayerDeps;
}

export type SbConnectionState = 'connected' | 'disconnected' | 'reconnecting';

const streamNames = (source: keyof typeof STREAM_EVENT_NAMES): string[] => Object.values(STREAM_EVENT_NAMES[source]);
const SUBSCRIBE_EVENTS = {
  Twitch: ['ChatMessage', 'Follow', 'Sub', 'ReSub', 'GiftSub', 'GiftBomb', 'Raid', 'Cheer', ...streamNames('Twitch')],
  YouTube: ['Message', 'NewSubscriber', 'NewSponsor', 'MemberMileStone', 'MembershipGift', 'SuperChat', 'SuperSticker', ...streamNames('YouTube')],
  Kick: ['ChatMessage', 'Follow', 'Subscription', 'Resubscription', 'GiftSubscription', 'MassGiftSubscription', 'KicksGifted', ...streamNames('Kick')],
};

const MAX_BACKOFF_MS = 30_000;
const DISCOVERY_TIMEOUT_MS = 2_000;
/** Left out of the blind retry (a refused Subscribe with no readable event list), so chat never depends on them. */
const NEWER_EVENTS = new Set([
  'YouTube.MemberMileStone', 'Kick.KicksGifted',
  ...(Object.keys(STREAM_EVENT_NAMES) as Array<keyof typeof STREAM_EVENT_NAMES>).flatMap(source => streamNames(source).map(name => `${source}.${name}`)),
]);
type SubscriptionEvents = Record<string, string[]>;

/** Project only local names; remote category keys may be lowercase (the documented shape). */
function supportedEvents(value: unknown, wanted: SubscriptionEvents): SubscriptionEvents | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  const result: SubscriptionEvents = {};
  for (const [source, names] of Object.entries(wanted)) {
    const matches = entries.filter(([key]) => key.toLowerCase() === source.toLowerCase());
    if (matches.length > 1) return null;
    const available: unknown = matches[0]?.[1] ?? [];
    if (!Array.isArray(available) || !available.every(name => typeof name === 'string')) return null;
    const supported = names.filter(name => available.includes(name));
    if (supported.length) result[source] = supported;
  }
  // An unrecognizable reply must not invalidate a successful Subscribe.
  return Object.keys(result).length ? result : null;
}

function hasChat(events: SubscriptionEvents): boolean {
  return Boolean(events.Twitch?.includes('ChatMessage') || events.YouTube?.includes('Message') || events.Kick?.includes('ChatMessage'));
}

/**
 * Streamer.bot WebSocket client. Connects, completes the optional auth
 * challenge, subscribes to chat events from every platform we know SB
 * supports, and pipes normalized events into the daemon's chat store.
 *
 * Designed to outlive transient SB disconnects: every drop schedules a
 * reconnect with exponential backoff, capped at MAX_BACKOFF_MS. The
 * connection-state event is published on the bus so the UI's status dot
 * stays accurate.
 */
export interface DoActionResult {
  data?: Record<string, unknown>;
  ok: boolean;
  /** SB's reported status, when we got a response. */
  status?: 'ok' | 'error';
  /** Resolved action name SB matched, or an error string. */
  detail?: string;
  error?: string;
  /** No answer in time: the request went out and its fate is unknown (`botReply.ts` keeps the own-line entry). */
  timedOut?: true;
  /** A reply send only: the account it went out as and the exact text posted. */
  sent?: SentReply;
}

interface PendingRequest {
  resolve: (r: DoActionResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DOACTION_RESPONSE_TIMEOUT_MS = 5000;

export class SbClient {
  private ws: WebSocket | null = null;
  private state: SbConnectionState = 'disconnected';
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private shuttingDown = false;
  /** When a connection that was up went down; null while connected, before the first connect, and after a stop. */
  private downSince: number | null = null;
  private lastError: string | undefined;
  private handshake: { id: string; request: 'Authenticate' | 'Subscribe' | 'GetEvents' } | null = null;
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private recoveringSubscription = false;
  private requestedEvents: SubscriptionEvents = SUBSCRIBE_EVENTS;
  private warning: string | undefined;
  /** Awaiting SB responses keyed by request id. */
  private pending = new Map<string, PendingRequest>();
  /** The replies this client sent, waiting for their echo: dropped at ingress, before the store, the bus and every CLI. */
  private readonly ownLines = new OwnLineMemory();

  private readonly security: SecurityLayerDeps;

  constructor(private opts: SbClientOptions) {
    this.security = opts.security ?? { config: () => DEFAULT_SECURITY_LAYER_CONFIG, log: new SecurityLayerLog() };
  }

  get connected(): boolean {
    return this.state === 'connected';
  }

  get connectionState(): SbConnectionState {
    return this.state;
  }

  get lastErrorMessage(): string | undefined {
    return this.lastError;
  }

  get subscriptionWarning(): string | undefined {
    return this.connected ? this.warning : undefined;
  }

  start(): void {
    this.shuttingDown = false;
    this.connect();
  }

  /**
   * Apply new connection settings at runtime (from the Settings page). If any
   * of url / password / reconnect interval actually changed, the current
   * socket is torn down and a fresh connection is opened with the new values.
   * No-op when nothing changed, so saving unrelated settings won't bounce SB.
   */
  applyConnectionConfig(cfg: { url: string; password: string; reconnectIntervalMs: number }): void {
    const changed =
      cfg.url !== this.opts.url ||
      cfg.password !== this.opts.password ||
      cfg.reconnectIntervalMs !== this.opts.reconnectIntervalMs;
    this.opts = { ...this.opts, ...cfg };
    if (!changed) return;
    logger.info({ url: cfg.url }, 'SB connection settings changed — reconnecting');
    this.attempt = 0;
    this.stop();
    this.start();
  }

  stop(): void {
    this.shuttingDown = true;
    this.clearHandshake();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    this.setState('disconnected');
    // A stop is no gap, whatever state it found: a drop before it is not carried into the next start.
    this.downSince = null;
  }

  /**
   * Backwards-compatible sync check: true if the WS write succeeded. Most
   * callers should prefer doActionAwait() which reports SB's actual result.
   */
  doAction(name: string, args: Record<string, unknown> = {}): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      logger.warn({ name }, 'SB DoAction dropped — not connected');
      return false;
    }
    const req: SbDoActionRequest = { request: 'DoAction', id: randomUUID(), action: { name }, args };
    try {
      this.ws.send(JSON.stringify(req));
      return true;
    } catch (err) {
      logger.warn({ err, name }, 'SB DoAction send failed');
      return false;
    }
  }

  /**
   * Invoke an SB action and await its response. Resolves with SB's reported
   * status so the caller can distinguish "SB queued the action" from "SB
   * couldn't find / run it". Resolves ok:false on timeout or disconnect.
   *
   * Note: SB's `status: ok` means the action was *queued*, not that every
   * sub-action (e.g. Send Message) succeeded — SB doesn't report sub-action
   * outcomes over the WS. So this confirms delivery + action match, which is
   * exactly the layer Nakama controls.
   */
  doActionAwait(name: string, args: Record<string, unknown> = {}): Promise<DoActionResult> {
    return this.requestAwait('DoAction', {action:{name},args});
  }

  async sendBotReply(platform: string, message: string): Promise<DoActionResult> {
    // Remembered before the send, forgotten on its failure: `ownLines.ts` owns the memory, `botReply.ts` the decision.
    return sendBotReply((name, fields) => this.requestAwait(name, fields), platform, message, (planned) => this.ownLines.remember(planned));
  }

  /**
   * Read each platform's session state. `GetBroadcaster` only asks: it runs no action and posts
   * nothing. Resolves ok:false on the timeout or when not connected, so a caller can say "unknown".
   */
  readBroadcaster(timeoutMs: number = DOACTION_RESPONSE_TIMEOUT_MS): Promise<DoActionResult> {
    return this.requestAwait('GetBroadcaster', {}, timeoutMs);
  }

  /** Read-only discovery; never executes an action. */
  readActions(timeoutMs: number = DOACTION_RESPONSE_TIMEOUT_MS): Promise<DoActionResult> {
    if (!this.connected) return Promise.resolve({ ok: false, error: 'not_connected' });
    return this.requestAwait('GetActions', {}, timeoutMs);
  }

  private requestAwait(
    request: string,
    fields: Record<string, unknown>,
    timeoutMs: number = DOACTION_RESPONSE_TIMEOUT_MS,
  ): Promise<DoActionResult> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, error: 'not_connected' });
    }
    const id = randomUUID();
    const req = { request, id, ...fields };
    return new Promise<DoActionResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: 'no_response_timeout', timedOut: true });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        this.ws!.send(JSON.stringify(req));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    });
  }

  private resolvePending(id: string, result: DoActionResult): void {
    const p = this.pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
    p.resolve(result);
  }

  private connect(): void {
    if (this.shuttingDown) return;
    if (this.ws) return;

    this.setState('reconnecting');
    logger.debug({ url: this.opts.url, attempt: this.attempt }, 'SB connecting');

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.opts.url);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      logger.debug({ err }, 'SB ws construction failed');
      this.scheduleReconnect();
      return;
    }

    this.ws = ws;
    this.recoveringSubscription = false;
    this.requestedEvents = SUBSCRIBE_EVENTS;

    ws.on('open', () => {
      logger.debug('SB ws open');
      // Authentication / subscribe will happen on the hello message.
    });

    ws.on('message', (data) => {
      this.handleInbound(data);
    });

    ws.on('error', (err: unknown) => {
      this.lastError = err instanceof Error ? err.message : String(err);
      logger.debug({ err }, 'SB ws error');
    });

    ws.on('close', (code, reason) => {
      logger.debug(
        { code, reason: typeof reason === 'string' ? reason : reason?.toString?.() },
        'SB ws closed',
      );
      this.ws = null;
      this.clearHandshake();
      if (this.connected) this.setState('disconnected');
      if (!this.shuttingDown) this.scheduleReconnect();
    });
  }

  private handleInbound(raw: RawData): void {
    let parsed: SbInbound;
    try {
      parsed = JSON.parse(raw.toString('utf-8')) as SbInbound;
    } catch (err) {
      logger.debug({ err }, 'SB ws non-JSON frame');
      return;
    }

    if (isHello(parsed)) {
      this.handleHello(parsed);
      return;
    }

    if (isEvent(parsed)) {
      const chat = parseChatEvent(parsed);
      if (chat) {
        if (this.ownLines.takeIfOwn(chat)) {
          logger.debug({ chatId: chat.id, platform: chat.platform }, 'SB chat: our own reply echoed back; dropped at ingress');
          return;
        }
        try {
          this.opts.onChat(chat);
        } catch (err) {
          logger.warn({ err, chatId: chat.id }, 'SB chat sink threw');
        }
        return;
      }
      // A stream going live or ending: the session tracker's, never an alert.
      const stream = parseStreamSignal(parsed);
      if (stream) {
        try {
          this.opts.onStream?.(stream);
        } catch (err) {
          logger.warn({ err, kind: stream.kind }, 'SB stream sink threw');
        }
        return;
      }
      // Not a chat message — try the alert parser (follow/sub/raid/…).
      const alert = parseAlertEvent(parsed);
      const onAlert = this.opts.onAlert;
      if (alert && onAlert) {
        logger.info({ kind: alert.kind, user: alert.user, platform: alert.platform }, 'SB alert received');
        // The security layer decides first: forwarded now, parked for the streamer, or dropped.
        const verdict = gateAlert(alert, this.security, (a) => {
          try {
            onAlert(a);
          } catch (err) {
            logger.warn({ err }, 'SB alert sink threw');
          }
        });
        if (verdict !== 'allow') logger.info({ kind: alert.kind, verdict }, 'SB alert stopped by the security layer');
      }
      return;
    }

    // Otherwise it's a response to a Subscribe/Authenticate/DoAction call.
    if (isResponse(parsed)) {
      if (this.handshake?.id === parsed.id) {
        this.handleHandshakeResponse(parsed);
        return;
      }
      const respArgs = (parsed as unknown as { args?: { actionName?: string } }).args;
      if (parsed.status === 'error') {
        logger.warn({ response: parsed }, 'SB response error');
        this.resolvePending(parsed.id, {
          ok: false,
          status: 'error',
          error: parsed.error ?? 'sb_error',
        });
      } else {
        logger.debug({ id: parsed.id }, 'SB response ok');
        this.resolvePending(parsed.id, {
          ok: true,
          status: 'ok',
          detail: respArgs?.actionName,
          data: parsed as unknown as Record<string, unknown>,
        });
      }
    }
  }

  private handleHandshakeResponse(response: SbResponse): void {
    const request = this.handshake!.request;
    this.clearHandshake();
    if (request === 'GetEvents') {
      this.retrySubscription(response.status === 'ok' ? supportedEvents(response.events, SUBSCRIBE_EVENTS) : null);
      return;
    }
    if (response.status !== 'ok') {
      if (request === 'Subscribe' && !this.recoveringSubscription) {
        this.lastError = response.error ?? 'SB Subscribe rejected';
        this.discoverEvents();
        return;
      }
      this.failHandshake(response.error ?? `SB ${request} rejected`);
      return;
    }
    if (request === 'Authenticate') {
      this.subscribe();
      return;
    }
    const accepted = supportedEvents(response.events, this.requestedEvents) ?? this.requestedEvents;
    if (!hasChat(accepted)) {
      this.failHandshake('SB accepted no supported chat events');
      return;
    }
    this.updateSubscriptionWarning(accepted);
    this.attempt = 0;
    this.lastError = undefined;
    this.setState('connected');
    logger.debug({ events: Object.keys(SUBSCRIBE_EVENTS) }, 'SB subscribed');
  }

  private failHandshake(error: string): void {
    this.clearHandshake();
    this.lastError = error;
    if (this.connected) this.setState('disconnected');
    logger.debug({ error }, 'SB handshake failed');
    this.ws?.close();
  }

  private clearHandshake(): void {
    this.handshake = null;
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
  }

  private discoverEvents(): void {
    this.recoveringSubscription = true;
    const req = { request: 'GetEvents' as const, id: randomUUID() };
    this.handshake = req;
    this.recoveryTimer = setTimeout(() => {
      this.clearHandshake();
      this.retrySubscription(null);
    }, DISCOVERY_TIMEOUT_MS);
    try { this.ws?.send(JSON.stringify(req)); }
    catch { this.clearHandshake(); this.retrySubscription(null); }
  }

  private retrySubscription(available: SubscriptionEvents | null): void {
    const reduced = available && Object.entries(SUBSCRIBE_EVENTS).some(([source, names]) => available[source]?.length !== names.length);
    const events = reduced ? available : Object.fromEntries(Object.entries(SUBSCRIBE_EVENTS).map(([source, names]) => [source, names.filter(name => !NEWER_EVENTS.has(`${source}.${name}`))]));
    if (!hasChat(events)) {
      this.failHandshake('SB offers no supported chat events');
      return;
    }
    this.subscribe(events);
    if (this.handshake) this.recoveryTimer = setTimeout(() => this.failHandshake('SB Subscribe retry timed out'), DOACTION_RESPONSE_TIMEOUT_MS);
  }

  private updateSubscriptionWarning(accepted: SubscriptionEvents): void {
    const dropped = Object.entries(SUBSCRIBE_EVENTS).flatMap(([source, names]) => names.filter(name => !accepted[source]?.includes(name)).map(name => `${source}.${name}`));
    const warning = dropped.length ? `Streamer.bot is connected without these events: ${dropped.join(', ')}.` : undefined;
    if (warning && warning !== this.warning) logger.warn(warning);
    this.warning = warning;
  }

  private handleHello(hello: SbHelloMessage): void {
    if (this.handshake || this.connected) return;
    const challenge: SbAuthChallenge | undefined =
      hello.info?.authentication ?? hello.authentication;

    logger.debug(
      {
        version: hello.info?.version,
        instanceId: hello.info?.instanceId,
        authRequired: Boolean(challenge),
      },
      'SB hello received',
    );

    if (challenge) {
      if (!this.opts.password) {
        logger.debug('SB requires auth but no password configured');
        this.failHandshake('SB requires a password — set settings.streamerBot.password');
        return;
      }
      const auth = computeAuth(this.opts.password, challenge);
      const req = {
        request: 'Authenticate',
        id: randomUUID(),
        authentication: auth,
      };
      this.handshake = { id: req.id, request: 'Authenticate' };
      try {
        this.ws?.send(JSON.stringify(req));
      } catch (err) {
        logger.debug({ err }, 'SB auth send failed');
        this.failHandshake(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    this.subscribe();
  }

  private subscribe(events: SubscriptionEvents = SUBSCRIBE_EVENTS): void {
    this.requestedEvents = events;
    const req: SbSubscribeRequest = {
      request: 'Subscribe',
      id: randomUUID(),
      events,
    };
    this.handshake = { id: req.id, request: 'Subscribe' };
    try {
      this.ws?.send(JSON.stringify(req));
    } catch (err) {
      logger.debug({ err }, 'SB subscribe send failed');
      this.failHandshake(err instanceof Error ? err.message : String(err));
    }
  }

  private scheduleReconnect(): void {
    if (this.shuttingDown) return;
    const base = this.opts.reconnectIntervalMs;
    const delay = Math.min(MAX_BACKOFF_MS, base * Math.pow(2, this.attempt));
    this.attempt += 1;
    logger.debug({ delay, attempt: this.attempt }, 'SB scheduling reconnect');
    this.setState('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private setState(next: SbConnectionState): void {
    if (this.state === next) return;
    const was = this.state;
    this.state = next;
    this.noteGap(was, next);
    logger.info({ state: next }, 'SB connection state changed');
    this.opts.bus.publish({ type: 'sb.connection', state: next });
  }

  /**
   * THE GAP LOG: Streamer.bot does not replay what it sent while the socket was down, so those lines never reach
   * Nakama. The one honest record is the gap itself: one line when a connection that was up comes back, with when
   * it went down and when it came back. A stop is no gap.
   */
  private noteGap(was: SbConnectionState, next: SbConnectionState): void {
    if (was === 'connected' && next !== 'connected') this.downSince = this.shuttingDown ? null : Date.now();
    if (next !== 'connected' || this.downSince === null) return;
    const upAt = Date.now(), downAt = this.downSince;
    this.downSince = null;
    logger.warn({ evt: 'streamerbot.gap', downAt: new Date(downAt).toISOString(), upAt: new Date(upAt).toISOString(), ms: upAt - downAt },
      'Streamer.bot reconnected: chat sent while the socket was down never reached Nakama.');
  }
}

function computeAuth(password: string, ch: SbAuthChallenge): string {
  // SB protocol: base64(sha256( base64(sha256(password + salt)) + challenge ))
  const secret = sha256Base64(password + ch.salt);
  return sha256Base64(secret + ch.challenge);
}

function sha256Base64(input: string): string {
  return createHash('sha256').update(input, 'utf-8').digest('base64');
}

function isHello(msg: SbInbound): msg is SbHelloMessage {
  return (msg as SbHelloMessage).request === 'Hello';
}

function isEvent(msg: SbInbound): msg is SbEventMessage {
  return Boolean((msg as SbEventMessage).event && (msg as SbEventMessage).data !== undefined);
}

function isResponse(msg: SbInbound): msg is SbResponse {
  return typeof (msg as SbResponse).id === 'string' && !isEvent(msg);
}
