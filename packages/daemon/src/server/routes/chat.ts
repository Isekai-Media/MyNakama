import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { ChatStore } from '../../stream/chat/store.js';
import type { EventBus } from '../../core/eventBus.js';
import type { ChatEvent, ChatPlatform } from '../../stream/chat/types.js';
import type { ChatVisibilityControl } from '../../core/events.js';

export interface ChatRouteDeps {
  store: ChatStore;
  bus: EventBus;
}

interface TestMessageBody {
  platform?: ChatPlatform;
  username?: string;
  displayName?: string;
  message?: string;
  /** Force a specific id — useful for dedupe testing. */
  id?: string;
  userId?: string;
}

const PLATFORM_ROTATION: ChatPlatform[] = ['twitch', 'youtube', 'kick'];
let rotationIndex = 0;

export function publishSyntheticChat(deps: ChatRouteDeps, event: ChatEvent): boolean {
  const accepted = deps.store.push(event);
  if (accepted && !deps.store.isHidden(event)) deps.bus.publish({ type: 'chat.message', chat: event });
  return accepted;
}

export async function chatRoutes(app: FastifyInstance, deps: ChatRouteDeps): Promise<void> {
  const control = (value: unknown): ChatVisibilityControl | undefined => value === undefined ? 'local-api'
    : value === 'desk' || value === 'streamer' || value === 'local-api' ? value : undefined;
  const errorStatus = (error: string) => error === 'audit_unavailable' ? 503 : error === 'not_found' ? 404 : 422;
  app.get<{ Querystring: { detail?: string } }>('/api/chat/hidden', async req => deps.store.visibility(req.query.detail === '1'));
  app.post<{ Body: { markId?: unknown; control?: unknown } | null }>('/api/chat/unhide', async (req, reply) => {
    const body = req.body;
    if (!body || typeof body.markId !== 'string' || !body.markId || !control(body.control)) {
      return reply.code(400).send({ error: 'invalid_unhide' });
    }
    const result = await deps.store.unhide(body.markId, control(body.control)!);
    if ('error' in result) return reply.code(errorStatus(result.error)).send(result);
    deps.bus.publish(result);
    return result;
  });
  // Same local-control guard as the adjacent routes. No platform action or click proof.
  app.post<{ Body: { chatEventId?: unknown; scope?: unknown; control?: unknown } | null }>('/api/chat/hide', async (req, reply) => {
    const body = req.body;
    if (!body || typeof body.chatEventId !== 'string' || !body.chatEventId || (body.scope !== 'line' && body.scope !== 'user') || !control(body.control)) {
      return reply.code(400).send({ error: 'invalid_hide' });
    }
    const result = await deps.store.hide(body.chatEventId, body.scope, control(body.control)!);
    if ('error' in result) return reply.code(errorStatus(result.error)).send(result);
    deps.bus.publish(result);
    return result;
  });
  app.get<{ Querystring: { limit?: string } }>('/api/chat', async (req) => {
    const limit = req.query.limit ? Math.max(1, Math.min(500, Number(req.query.limit))) : 200;
    return { events: deps.store.recent(limit) };
  });

  /**
   * Inject a synthetic chat event into the pipeline. Same code path as a
   * real SB event: chat store push + bus publish. Useful for verifying the
   * UI feed end-to-end without going live on a real platform.
   */
  app.post<{ Body?: TestMessageBody }>('/api/chat/test', async (req) => {
    const body = req.body ?? {};
    const platform: ChatPlatform =
      body.platform ?? PLATFORM_ROTATION[rotationIndex++ % PLATFORM_ROTATION.length]!;
    const username = body.username ?? 'NakamaTest';
    const displayName = body.displayName ?? 'Nakama Test';
    const message = body.message ?? `Test message from ${platform} (${new Date().toLocaleTimeString()})`;

    const event: ChatEvent = {
      id: body.id ?? randomUUID(),
      ts: Date.now(),
      platform,
      username: username.toLowerCase(),
      ...(typeof body.userId === 'string' && body.userId ? { userId: 'synthetic:' + body.userId } : {}),
      displayName,
      message,
      color: '#ec4899',
      // Injected events draft replies (visible in the feed) but never post
      // to a real platform — safe to click during a live stream.
      test: true,
    };

    const accepted = publishSyntheticChat(deps, event);
    return { ok: true, accepted, event };
  });
}
