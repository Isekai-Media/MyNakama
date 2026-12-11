import type { FastifyInstance } from 'fastify';
import type { EventBus } from '../core/eventBus.js';
import type { PersonaManager } from '../personas/manager.js';
import type { SettingsStore } from '../settings/store.js';
import { normalizeChatOverlay } from '../settings/chatOverlay.js';
import { normalizeChatWindow } from '../settings/chatWindow.js';
import { logger } from '../core/logger.js';
import type { PersonaWarmupState } from '../personas/warmup.js';
import { installKeepalive, type PingableSocket } from './wsKeepalive.js';
import type { HelloMessage } from '@nakama/contracts/events';
import type { ChatOverlaySettings } from '@nakama/contracts/settings';

export interface WsDeps {
  settings: SettingsStore;
  bus: EventBus;
  manager: PersonaManager;
  /** Each On persona's warm-up as it stands, for a panel that connects mid-session. */
  warmups?: () => PersonaWarmupState[];
  sbConnected: () => boolean;
  sbState: () => 'connected' | 'disconnected' | 'reconnecting';
}

export async function wsRoutes(app: FastifyInstance, deps: WsDeps, version: string): Promise<void> {
  app.get<{ Querystring: { moderation?: string; only?: string | string[] } }>('/ws', { websocket: true }, (socket, request) => {
    // Delivery opt-in. With the panel proof on, asking for it needs the window's ticket (`wsSocketNeedsProof`).
    const moderation = wantsModeration(request.query);
    // `only=a,b`: a page that names the events it renders hears those and nothing else (the stage's `obs.scene`,
    // the OBS chat page's chat events). Its hello carries no persona state: only the saved chat look, when it asks for
    // that look's live event.
    const only = onlyTypes(request.query.only);
    const hello: HelloMessage | NarrowHello = only ? narrowHello(only, deps) : {
      chatOverlay: normalizeChatOverlay(deps.settings.get().chatOverlay),
      chatWindow: normalizeChatWindow(deps.settings.get().chatWindow),
      type: 'hello',
      daemonVersion: version,
      sbConnected: deps.sbConnected(),
      sbState: deps.sbState(),
      personas: deps.manager.snapshot(),
      warmups: deps.warmups?.() ?? [],
    };
    safeSend(socket, hello);

    const unsubscribe = deps.bus.subscribe((event) => {
      if (only && !only.has(event.type)) return;
      if (event.type === 'moderation.action' && !moderation) return;
      safeSend(socket, event);
    });

    const stopKeepalive = installKeepalive(socket as unknown as PingableSocket, '/ws');

    socket.on('close', () => {
      unsubscribe();
      stopKeepalive();
    });
    socket.on('error', (err: unknown) => {
      logger.debug({ err }, 'ws /ws error');
      unsubscribe();
      stopKeepalive();
    });
  });
}

/**
 * The event types a socket may name in `only=` without the panel proof: what the OBS pages render and nothing else.
 * The OBS chat page's `CHAT_OVERLAY_EVENTS` and the stage's `obs.scene`; `wsPanel.test.ts` reads both pages and pins
 * this list to them. A reply draft, a persona's state or any other bus event is the window's alone.
 */
export const WS_OPEN_TYPES: readonly string[] = ['chat.message', 'chat.hidden', 'chat.restored', 'chat.overlay.settings', 'obs.scene'];

export interface WsQuery { moderation?: unknown; only?: unknown }

/** The moderation opt-in, read one way for the delivery and for the proof. */
function wantsModeration(query: WsQuery | undefined): boolean {
  return query?.moderation === '1';
}

/**
 * Whether a `/ws` socket carries more than the OBS pages may hear, and so needs the panel proof's ticket when the proof
 * is on: the plain feed, the moderation opt-in, or an `only=` naming any type outside `WS_OPEN_TYPES`.
 */
export function wsSocketNeedsProof(query: WsQuery | undefined): boolean {
  if (wantsModeration(query)) return true;
  const raw = query?.only;
  if (raw === undefined) return true;
  const parts = Array.isArray(raw) ? raw : [raw];
  if (!parts.every((part): part is string => typeof part === 'string')) return true;
  const only = onlyTypes(parts);
  return only === null || [...only].some(type => !WS_OPEN_TYPES.includes(type));
}

/** The hello a narrowed socket gets: the type, and the saved chat look only when the page follows its live event. */
interface NarrowHello { type: 'hello'; chatOverlay?: ChatOverlaySettings }

/** The event types an `only=` asks for; null when the query names none (the full bus). A present but empty list hears nothing. */
function onlyTypes(query: string | string[] | undefined): ReadonlySet<string> | null {
  if (query === undefined) return null;
  const parts = (Array.isArray(query) ? query : [query]).flatMap(q => q.split(','));
  return new Set(parts.map(t => t.trim()).filter(Boolean));
}

function narrowHello(only: ReadonlySet<string>, deps: WsDeps): NarrowHello {
  return only.has('chat.overlay.settings')
    ? { type: 'hello', chatOverlay: normalizeChatOverlay(deps.settings.get().chatOverlay) }
    : { type: 'hello' };
}

function safeSend(socket: { readyState: number; send: (data: string) => void }, msg: unknown): void {
  if (socket.readyState !== 1 /* OPEN */) return;
  try {
    socket.send(JSON.stringify(msg));
  } catch (err) {
    logger.debug({ err }, 'ws send failed');
  }
}
