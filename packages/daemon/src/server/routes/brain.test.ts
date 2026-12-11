/**
 * The stand-in brain and the capabilities view (server/routes/brain.ts). A fake renderer stands behind the body: it
 * takes each `move` command, answers it and reports the state the way the engine's move lane does. The stand-in's
 * reply goes through `ConversationService.streamerAct`, the function the spoken turn uses.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { brainRoutes } from './brain.js';
import { ConversationService } from '../../avatar/conversation.js';
import { CompanionBody } from '../../avatar/body.js';
import type { CliPool } from '../../avatar/cliPool.js';

const PLACES = ['left_edge', 'left', 'centre', 'right', 'right_edge'];
const REGISTRY = {
  v: 1,
  actions: [{ name: 'sit', does: 'sits' }, { name: 'hide', does: 'goes off screen' }],
  places: PLACES.map((name) => ({ name, is: `the ${name}`, holds: 'lands' })),
  words: [{ name: 'stay', is: 'holds until another command' }],
  scene: [{ name: 'left_wall', kind: 'wall', lands: false, is: 'the left border of the stream picture' }],
};

let app: FastifyInstance, body: CompanionBody, sent: Array<Record<string, unknown>>, zone: string;

beforeEach(async () => {
  sent = []; zone = 'centre';
  // The fake renderer: a place is walked to (a state under way, then a state holding there); `sit` is refused; `hide`
  // is taken and never reports a hold.
  // It answers on a later tick, as a socket does: never inside the send itself.
  const renderer = (cmd: Record<string, unknown>) => { sent.push(cmd); setTimeout(() => answer(cmd), 1); };
  const answer = (cmd: Record<string, unknown>) => {
    const name = (cmd.place ?? cmd.action) as string, field = cmd.place ? 'place' : 'action';
    if (name === 'sit') { body.ingest({ kind: 'moveAnswer', field, name, outcome: 'refused', reason: 'it is playing with the ball', state: `${zone}, stand, lively` }); return; }
    body.ingest({ kind: 'moveAnswer', field, name, outcome: 'accepted', reason: `walks to the ${name}`, state: `${zone}, going to ${name}, lively` });
    if (name === 'hide') return;
    setTimeout(() => body.ingest({ kind: 'bodyState', line: `${zone}, going to ${name}, lively`, hold: null, energy: 'lively' }), 20);
    setTimeout(() => { zone = name; body.ingest({ kind: 'bodyState', line: `${name}, stand, holding until told, lively`, hold: 'until told', energy: 'lively' }); }, 120);
  };
  body = new CompanionBody({ send: (cmd) => renderer(cmd as unknown as Record<string, unknown>) });
  body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
  body.ingest({ kind: 'bodyState', line: 'centre, stand, lively', hold: null, energy: 'lively' });
  const pool = { submit: () => { throw new Error('the stand-in never calls a model'); }, warm: () => undefined } as unknown as CliPool;
  const conversation = new ConversationService({ pool, speak: () => { throw new Error('the stand-in never speaks'); }, thinking: () => undefined, body });
  app = Fastify();
  await brainRoutes(app, { conversation, body });
});
afterEach(async () => { await app.close(); });

const standIn = async (reply: unknown, waitMs?: number) => app.inject({ method: 'POST', url: '/api/brain/stand-in', payload: { reply, ...(waitMs !== undefined ? { waitMs } : {}) } });

it('a script of skill lines: each is sent as one exact command, and the answer says where the body ended up', async () => {
  const script: Array<[string, Record<string, unknown>, string]> = [
    ['On my way. SKILL go_edge left', { v: 1, cmd: 'move', place: 'left_edge' }, 'left_edge'],
    ['SKILL go_edge right', { v: 1, cmd: 'move', place: 'right_edge' }, 'right_edge'],
    ['SKILL center', { v: 1, cmd: 'move', place: 'centre' }, 'centre'],
  ];
  for (const [reply, command, where] of script) {
    const r = (await standIn(reply)).json();
    expect(r).toMatchObject({ ok: true, sent: 'sent', settled: true, answer: { outcome: 'accepted' }, state: `${where}, stand, holding until told, lively` });
    expect(sent.at(-1)).toEqual(command);
  }
  expect((await standIn('On my way. SKILL go_side left')).json().said).toBe('On my way.');
});

it('improvise walks its steps in order and settles after the last', async () => {
  const r = (await standIn('SKILL improvise go_edge left, center')).json();
  expect(sent).toEqual([{ v: 1, cmd: 'move', place: 'left_edge' }, { v: 1, cmd: 'move', place: 'centre' }]);
  expect(r).toMatchObject({ ok: true, settled: true, state: 'centre, stand, holding until told, lively' });
});

it('a refusal comes back as a refusal: the renderer\'s, the book\'s, and a reply with no line at all', async () => {
  expect((await standIn('SKILL play sit')).json()).toMatchObject({ ok: true, sent: 'sent', settled: true, answer: { field: 'action', name: 'sit', outcome: 'refused', reason: 'it is playing with the ball' } });
  const closed = (await standIn('SKILL go_edge up')).json();
  expect(closed).toMatchObject({ ok: true, sent: null, settled: true });
  expect(closed.status).toContain('last act line: refused; the reason, as display text only: go_edge: it takes one of: left, right');
  expect((await standIn('just words')).json()).toMatchObject({ ok: true, said: 'just words', sent: null });
  expect(sent).toEqual([{ v: 1, cmd: 'move', action: 'sit' }]);
});

it('a wait that runs out says so, and a reply that is not text is a 400', async () => {
  const r = (await standIn('SKILL hide', 200)).json();
  expect(r).toMatchObject({ ok: true, sent: 'sent', settled: false });
  expect((await standIn('')).statusCode).toBe(400);
  expect((await standIn(42)).statusCode).toBe(400);
});

it('the capabilities view is the book as it stands for this body', async () => {
  const book = (await app.inject('/api/brain/skill-book')).json();
  expect(book).toMatchObject({ connected: true, v: 1 });
  expect(book.chapters.map((c: { id: string }) => c.id)).toEqual(['movement', 'actions', 'voice', 'helpers', 'chat', 'alerts', 'obs', 'memory', 'etiquette', 'moderation', 'custom', 'desktop', 'polls', 'redemptions', 'engagement', 'plugins', 'effects']);
  // The version gate, as the Studio greys it: a chapter of a later version, closed, with the reason.
  expect(book.chapters.find((c: { id: string }) => c.id === 'desktop')).toMatchObject({ since: 2, status: 'coming-soon', rows: [{ name: 'desktop_mode', status: 'coming-soon', open: false, why: 'coming in a later version' }] });
  expect(book.chapters.find((c: { id: string }) => c.id === 'voice')).toMatchObject({ since: 1, status: 'available', rows: [{ name: 'speak', auto: true, open: true }] });
  const movement = book.chapters[0].rows;
  expect(movement.find((r: { name: string }) => r.name === 'go_edge')).toMatchObject({ open: true, choices: ['left', 'right'], does: 'goes all the way to the left or right wall of the picture' });
  expect(movement.find((r: { name: string }) => r.name === 'come_closer')).toMatchObject({ open: false, why: 'this body cannot do it here' });
  expect(book.chapters.find((c: { id: string }) => c.id === 'memory').rows.find((r: { name: string }) => r.name === 'remember')).toMatchObject({ open: false, why: 'nothing answers it right now' });
});
