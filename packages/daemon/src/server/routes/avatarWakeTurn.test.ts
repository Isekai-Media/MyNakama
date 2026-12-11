/**
 * The wake's body cue, the route's half.
 *
 * A woken ask's `mic.sentence` is published only once its turn settles, after the reply: too late for "it heard me".
 * So the turn BEGINNING is its own bus event, `wake.turn`, published from the one place a woken ask reaches the
 * conversation (the route's `converse` helper): once per woken converse, before the sentence's `answered`; once when a
 * held woken line's release actually runs; never for a plain ask, a heard row or a dropped line. The brain turns it
 * into the body cue (`avatar/brain.ts`). The recorder saves nothing for it: it carries ids, never words.
 *
 * RED FIRST: on 9e7bdbeb no `wake.turn` is ever published.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { HEARD_ROUTE, type DaemonEvent } from '@nakama/contracts/events';
import { avatarRoutes } from './avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';
import { DEFAULT_SECURITY_LAYER_CONFIG, type LayerDecision } from '../../security/layer/contract.js';
import { SecurityLayerLog } from '../../security/layer/log.js';
import { MemoryDb } from '../../memory/record/store.js';
import { Recorder } from '../../memory/record/recorder.js';
import { StreamSessions } from '../../memory/record/session.js';

let app: FastifyInstance;
afterEach(async () => { await app?.close(); vi.clearAllMocks(); });

const WAKE = { id: 'wake-0001', contextIds: ['h-1'] };

async function serve(o: { decision?: LayerDecision; log?: SecurityLayerLog } = {}) {
  const bus = new EventBus();
  /** Every bus event in order, as `type` or `type:fate`. */
  const order: string[] = [];
  const turns: Array<Extract<DaemonEvent, { type: 'wake.turn' }>> = [];
  bus.subscribe((e) => {
    order.push(e.type === 'mic.sentence' ? `mic.sentence:${e.fate}` : e.type);
    if (e.type === 'wake.turn') turns.push(e);
  });
  const converse = vi.fn(async (text: string) => {
    order.push('converse'); // the turn begins here: the cue must already be out
    return { ok: true, reply: `re: ${text}` };
  });
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, {
    hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus,
    conversation: { converse } as never,
    manager: { activeForRoles: () => ({ id: 'yuna' }), list: () => [] } as never,
    securityLayer: {
      check: ((input: { text: string }) => o.decision ?? { kind: 'allow' as const, text: input.text }) as never,
      config: () => DEFAULT_SECURITY_LAYER_CONFIG, markers: () => ['<<END>>'], ...(o.log ? { log: o.log } : {}),
    },
  });
  await app.ready();
  return { order, turns, converse };
}
const converseWith = (body: object) => app.inject({ method: 'POST', url: '/api/avatar/converse', payload: body });

describe('wake.turn: the woken ask begins', () => {
  it('RED: one wake.turn per woken converse, before the turn runs and before its mic.sentence answered', async () => {
    const s = await serve();
    const before = Date.now();
    await converseWith({ text: 'what do you think', wake: WAKE });
    expect(s.turns).toHaveLength(1);
    expect(s.turns[0]).toEqual({ type: 'wake.turn', wakeId: 'wake-0001', personaId: 'yuna', at: expect.any(Number) });
    expect(s.turns[0]!.at).toBeGreaterThanOrEqual(before);
    expect(s.order).toEqual(['wake.turn', 'converse', 'mic.sentence:answered']);
  });

  it('it carries ids only: never the ask\'s words nor its context', async () => {
    const s = await serve();
    await converseWith({ text: 'what do you think', wake: WAKE });
    const flat = JSON.stringify(s.turns[0]);
    expect(flat).not.toContain('what do you think');
    expect(flat).not.toContain('chat says hi');
  });

  it('a plain ask publishes none', async () => {
    const s = await serve();
    await converseWith({ text: 'hello dragon' });
    expect(s.converse).toHaveBeenCalledOnce();
    expect(s.turns).toHaveLength(0);
  });

  it('a heard row publishes none', async () => {
    const s = await serve();
    await app.inject({ method: 'POST', url: HEARD_ROUTE, payload: { id: 'a1b2c3d4-0000-4000-8000-000000000001', text: 'boss at forty', heardAt: Date.now(), reason: 'asleep' } });
    expect(s.order).toEqual(['mic.sentence:heard']);
  });

  it('a woken line the layer drops publishes none', async () => {
    const s = await serve({ decision: { kind: 'drop', reason: 'blocked_unsafe' } });
    await converseWith({ text: 'what do you think', wake: WAKE });
    expect(s.order).toEqual(['mic.sentence:dropped']);
  });

  it('a held woken line publishes none while it waits, and once when its release actually runs', async () => {
    const held = new SecurityLayerLog();
    const s = await serve({ decision: { kind: 'hold', reason: 'held_for_review', text: 'what do you think' }, log: held });
    const res = await converseWith({ text: 'what do you think', wake: WAKE });
    expect(res.statusCode).toBe(202);
    expect(s.order).toEqual(['mic.sentence:held']);
    expect(held.release(held.held()[0]!.id)).toBe(true);
    await vi.waitFor(() => expect(s.order).toContain('mic.sentence:answered'));
    expect(s.order).toEqual(['mic.sentence:held', 'wake.turn', 'converse', 'mic.sentence:answered']);
    expect(s.turns).toHaveLength(1);
  });

  it('a held woken line that is discarded never publishes one', async () => {
    const held = new SecurityLayerLog();
    const s = await serve({ decision: { kind: 'hold', reason: 'held_for_review', text: 'what do you think' }, log: held });
    await converseWith({ text: 'what do you think', wake: WAKE });
    held.discard(held.held()[0]!.id);
    await vi.waitFor(() => expect(s.order).toContain('mic.sentence:discarded'));
    expect(s.turns).toHaveLength(0);
  });
});

describe('the recorder and wake.turn (record/recorder.ts, read only)', () => {
  it('saves nothing for a wake.turn: no entry, no session', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nakama-wake-turn-test-'));
    const db = MemoryDb.open({ path: join(dir, 'nakama-memory.db') });
    try {
      const bus = new EventBus();
      new Recorder({ bus, db, sessions: new StreamSessions({ bus, newId: () => 's1' }) });
      bus.publish({ type: 'wake.turn', wakeId: 'wake-0001', personaId: 'yuna', at: 5_000 });
      expect(db.db.all('SELECT * FROM entries')).toEqual([]);
      expect(db.db.all('SELECT * FROM sessions')).toEqual([]);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
