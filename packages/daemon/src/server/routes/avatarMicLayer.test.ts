/** The mic behind the security layer (B1): the Studio's spoken turn is checked as channel `mic`, sender `streamer`,
 *  BEFORE ConversationService.converse; a drop or a hold never reaches the CLI; an allow sends the layer's text. */
import { afterEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { avatarRoutes } from './avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';
import { DEFAULT_SECURITY_LAYER_CONFIG, type LayerCheck, type LayerDecision } from '../../security/layer/contract.js';
import { SecurityLayerLog } from '../../security/layer/log.js';

let app: FastifyInstance;
afterEach(async () => { await app?.close(); });

async function serve(decision: LayerDecision | null, log?: SecurityLayerLog) {
  const order: string[] = [];
  const converse = vi.fn(async (text: string) => { order.push('converse'); return { ok: true, reply: `re: ${text}` }; });
  const check = vi.fn<LayerCheck>(() => { order.push('check'); return decision!; });
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, {
    hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus: new EventBus(),
    conversation: { converse } as never,
    ...(decision ? { securityLayer: { check, config: () => DEFAULT_SECURITY_LAYER_CONFIG, markers: () => ['<<END>>'], ...(log ? { log } : {}) } } : {}),
  });
  await app.ready();
  const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', payload: { text: '  hello dragon  ' } });
  return { res, order, converse, check };
}

it('the check runs first, as the mic channel with the streamer as sender and the persona’s markers', async () => {
  const { res, order, check, converse } = await serve({ kind: 'allow', text: 'hello dragon (clean)' });
  expect(order).toEqual(['check', 'converse']);
  expect(check).toHaveBeenCalledWith(
    { channel: 'mic', text: 'hello dragon', sender: { role: 'streamer' }, markers: ['<<END>>'] },
    DEFAULT_SECURITY_LAYER_CONFIG,
  );
  expect(converse.mock.calls[0]![0]).toBe('hello dragon (clean)');
  expect(res.statusCode).toBe(200);
});

it('a dropped line never reaches the CLI and says why', async () => {
  const { res, converse } = await serve({ kind: 'drop', reason: 'too_long' });
  expect(converse).not.toHaveBeenCalled();
  expect(res.statusCode).toBe(403);
  expect(res.json()).toMatchObject({ ok: false, reason: 'too_long' });
});

it('a held line with no log to park it in is refused honestly (403, held_not_parked) and never reaches the CLI', async () => {
  const { res, converse } = await serve({ kind: 'hold', reason: 'held_for_review', text: 'hello dragon' });
  expect(converse).not.toHaveBeenCalled();
  expect(res.statusCode).toBe(403);
  expect(res.json()).toMatchObject({ ok: false, reason: 'held_not_parked' });
});

it('with no layer composed yet the turn goes through as today', async () => {
  const { res, converse } = await serve(null);
  expect(converse.mock.calls[0]![0]).toBe('hello dragon');
  expect(res.statusCode).toBe(200);
});

// ── Step 2: the mic's decisions go into the layer's one log ──

it('a dropped mic line is recorded with its reason and the sanitized text, never the raw line', async () => {
  const log = new SecurityLayerLog();
  const { res, converse } = await serve({ kind: 'drop', reason: 'too_long' }, log);
  expect(res.statusCode).toBe(403);
  expect(converse).not.toHaveBeenCalled();
  expect(log.list()).toEqual([expect.objectContaining({ channel: 'mic', kind: 'drop', reason: 'too_long', text: 'hello dragon' })]);
  expect(log.held()).toEqual([]);
});

it('a held mic line is parked, and its release sends the layer’s text to the conversation exactly once', async () => {
  const log = new SecurityLayerLog();
  const { res, converse } = await serve({ kind: 'hold', reason: 'held_for_review', text: 'hello dragon (clean)' }, log);
  expect(res.statusCode).toBe(202);
  const [held] = log.held();
  expect(held).toMatchObject({ channel: 'mic', kind: 'hold', reason: 'held_for_review', text: 'hello dragon (clean)' });
  expect(res.json()).toMatchObject({ ok: false, held: true, id: held!.id });
  expect(converse).not.toHaveBeenCalled();
  expect(log.release(held!.id)).toBe(true);
  expect(log.release(held!.id)).toBe(false);
  await vi.waitFor(() => expect(converse).toHaveBeenCalledOnce());
  expect(converse.mock.calls[0]![0]).toBe('hello dragon (clean)');
});

it('a discarded mic line never reaches the conversation', async () => {
  const log = new SecurityLayerLog();
  const { converse } = await serve({ kind: 'hold', reason: 'held_for_review', text: 'hello dragon' }, log);
  expect(log.discard(log.held()[0]!.id)).toBe(true);
  await new Promise((r) => setTimeout(r, 10));
  expect(converse).not.toHaveBeenCalled();
});

it('an allowed mic line is not logged (the log keeps what the layer set aside)', async () => {
  const log = new SecurityLayerLog();
  await serve({ kind: 'allow', text: 'hello dragon' }, log);
  expect(log.list()).toEqual([]);
});
