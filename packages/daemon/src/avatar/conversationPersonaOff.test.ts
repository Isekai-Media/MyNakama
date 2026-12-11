/**
 * The persona is off: a spoken or typed turn, or a quick-menu pick, reaches a pool with no persona
 * running. The companion says it is off and how to turn it on, never "I lost my thought"; that line stays for a real
 * failure while the persona is on. The converse route names the off state (`reason: persona_off`) so the shell and the
 * pages can say their own words for it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
vi.mock('../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { ConversationService, PERSONA_OFF_LINE, PERSONA_OFF_REASON, SILENT_CLOSERS, STILL_LOADING_REASON, personaIsOff } from './conversation.js';
import { CliPool, POOL_NO_PERSONA_ERROR, type TurnResult } from './cliPool.js';
import { avatarRoutes } from '../server/routes/avatar.js';
import { AvatarHub } from './hub.js';
import { EventBus } from '../core/eventBus.js';

/** A pool that answers every turn with `result` at once. */
const poolAnswering = (result: TurnResult): CliPool => ({ submit: async () => result, warm: () => undefined }) as unknown as CliPool;

/** The real pool with no persona running: its own refusal, not a stand-in. */
function poolWithNoPersona(): CliPool {
  const pool = new CliPool({ bus: new EventBus(), sessionsDir: 'unused', personasDir: 'unused', activePersona: () => undefined });
  pool.registerRole({ role: 'conversation', label: 'conversation', replyWaitMs: 1000 });
  return pool;
}

describe('the persona is off', () => {
  it('a spoken turn says the persona is off and how to turn it on, once, and never the failure line', async () => {
    const spoken: string[] = [];
    const svc = new ConversationService({ pool: poolWithNoPersona(), speak: (t) => spoken.push(t), thinking: () => undefined, fillerAcks: () => true });
    const r = await svc.converse('hello there');
    expect(r).toEqual({ ok: false, error: POOL_NO_PERSONA_ERROR });
    expect(spoken).toEqual([PERSONA_OFF_LINE]);
    expect(PERSONA_OFF_LINE).toMatch(/not switched on/i);
    expect(PERSONA_OFF_LINE).toMatch(/turn me on/i);
    expect(PERSONA_OFF_LINE).toMatch(/talk box/i);
    expect(PERSONA_OFF_LINE).not.toBe(SILENT_CLOSERS.failed);
  });

  it('a real failure while the persona is on keeps the failure line, and a Brain that did not start is a failure, not off', async () => {
    for (const error of ['persona_input_mismatch', `${POOL_NO_PERSONA_ERROR}: the Brain did not start. claude was not found`]) {
      const spoken: string[] = [];
      const svc = new ConversationService({ pool: poolAnswering({ ok: false, error, ms: 0 }), speak: (t) => spoken.push(t), thinking: () => undefined });
      await svc.converse('hello there');
      expect(spoken).toEqual([SILENT_CLOSERS.failed]);
    }
    expect(personaIsOff(POOL_NO_PERSONA_ERROR)).toBe(true);
    expect(personaIsOff(`${POOL_NO_PERSONA_ERROR}: the Brain did not start. x`)).toBe(false);
    expect(personaIsOff(undefined)).toBe(false);
  });
});

describe('the converse route names the off state', () => {
  let app: FastifyInstance;
  afterEach(async () => { await app?.close(); });

  async function send(payload: Record<string, unknown>) {
    const spoken: string[] = [];
    const conversation = new ConversationService({ pool: poolWithNoPersona(), speak: (t) => spoken.push(t), thinking: () => undefined });
    app = Fastify();
    await app.register(websocket);
    await avatarRoutes(app, { hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus: new EventBus(), conversation });
    await app.ready();
    const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', payload });
    return { res, spoken };
  }

  it.each([
    ['the mic', { text: 'hello' }],
    ['the talk box', { text: 'hello', typed: true }],
    ['a quick-menu pick (the same typed send)', { text: 'Tell me a joke.', typed: true }],
  ])('%s: 502 with reason persona_off, and the companion says the off line', async (_path, payload) => {
    const { res, spoken } = await send(payload);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ ok: false, reason: PERSONA_OFF_REASON });
    expect(spoken).toEqual([PERSONA_OFF_LINE]);
  });

  it('just switched on, while the seats still check in: 502 with reason loading, and nothing is spoken', async () => {
    const spoken: string[] = [];
    const bus = { loaded: () => false, holding: () => ['chat'], take: () => ({ lines: [], commit: () => undefined }), call: vi.fn() };
    const conversation = new ConversationService({ pool: poolAnswering({ ok: true, reply: 'hi', ms: 0 }), speak: (t) => spoken.push(t), thinking: () => undefined, bus: bus as never });
    app = Fastify();
    await app.register(websocket);
    await avatarRoutes(app, { hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus: new EventBus(), conversation });
    await app.ready();
    const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', payload: { text: 'hello', typed: true } });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ ok: false, reason: STILL_LOADING_REASON });
    expect(spoken).toEqual([]);
  });

  it('a real failure carries no off reason', async () => {
    const conversation = new ConversationService({ pool: poolAnswering({ ok: false, error: 'boom', ms: 0 }), speak: () => undefined, thinking: () => undefined });
    app = Fastify();
    await app.register(websocket);
    await avatarRoutes(app, { hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus: new EventBus(), conversation });
    await app.ready();
    const res = await app.inject({ method: 'POST', url: '/api/avatar/converse', payload: { text: 'hello', typed: true } });
    expect(res.statusCode).toBe(502);
    expect(res.json()).not.toHaveProperty('reason');
  });
});
