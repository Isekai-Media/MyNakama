/**
 * The route end of the wake's asked window (Dev Suite case 6): a woken `POST /api/avatar/converse`, answered
 * by a REAL `ConversationService` whose pool hands the Brain's answer over the way the module and the pool do (fed to
 * the persona's `ReplyDecoder`, settled with the block's folded `text` and its `lines`). A reply whose last line is
 * `ASKED` answers `asked: true`; one that does not ask answers without it.
 *
 * RED FIRST on 1205501d: the decoder folded `…?\nASKED` onto one line and the route answered with no `asked`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));
import { HEARD_ROUTE } from '@nakama/contracts/events';
import { avatarRoutes } from './avatar.js';
import { AvatarHub } from '../../avatar/hub.js';
import { EventBus } from '../../core/eventBus.js';
import { ConversationService } from '../../avatar/conversation.js';
import type { CliPool, TurnResult } from '../../avatar/cliPool.js';
import { ReplyDecoder } from '../../personas/decoder.js';
import { DEFAULT_SECURITY_LAYER_CONFIG } from '../../security/layer/contract.js';

const MARKERS = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };

/** The pool's settle on a decoded block (`cliPool.ts`): the folded text, and the lines beside it. */
function decoded(answer: string): Promise<TurnResult> {
  return new Promise((resolve) => {
    const d = new ReplyDecoder({ ...MARKERS, onBlock: (b) => resolve({ ok: true, reply: b.text.trim(), ...(b.lines ? { lines: b.lines } : {}), ms: 5 }) });
    d.feed(`\n${answer}\n`);
    d.dispose();
  });
}

let app: FastifyInstance;
afterEach(async () => { await app?.close(); vi.clearAllMocks(); });

async function serve(answer: string) {
  const pool = {
    submit: () => decoded(answer),
    warm: () => undefined,
    responseMarkers: () => ({ open: MARKERS.openMarker, close: MARKERS.closeMarker, skip: MARKERS.skipMarker }),
  } as unknown as CliPool;
  const conversation = new ConversationService({ pool, speak: () => undefined, thinking: () => undefined, fillerAcks: () => false });
  app = Fastify();
  await app.register(websocket);
  await avatarRoutes(app, {
    hub: new AvatarHub({ bus: new EventBus() }), store: {} as never, bus: new EventBus(),
    conversation: conversation as never,
    manager: { activeForRoles: () => ({ id: 'yuna' }), list: () => [] } as never,
    securityLayer: { check: ((input: { text: string }) => ({ kind: 'allow' as const, text: input.text })) as never, config: () => DEFAULT_SECURITY_LAYER_CONFIG, markers: () => ['<<END>>'] },
  });
  await app.ready();
}

const woken = async () => {
  await app.inject({ method: 'POST', url: HEARD_ROUTE, payload: { id: 'a1b2c3d4-0000-4000-8000-000000000001', text: 'I want a new overlay colour', heardAt: Date.now() - 1_000, reason: 'asleep' } });
  return app.inject({ method: 'POST', url: '/api/avatar/converse', payload: { text: 'ask me which colour I like best', wake: { id: 'wake-0001', contextIds: ['a1b2c3d4-0000-4000-8000-000000000001'] } } });
};

describe('woken /converse through the decoded reply (case 6)', () => {
  it('RED: a reply ending on the ASKED line answers asked: true, without the word', async () => {
    await serve('🎤 Reply:\nWhich colour do you like best?\nASKED\n🎤 End');
    const res = await woken();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, asked: true, reply: 'Which colour do you like best?' });
  });

  it('a reply that does not ask answers without asked', async () => {
    await serve('🎤 Reply:\nready\n🎤 End');
    const res = await woken();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, reply: 'ready' });
  });
});
