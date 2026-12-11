import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { afterEach, describe, expect, it } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { installLocalControlGuard } from '../server/localControl.js';
import { voiceRoutes } from '../server/routes/voice.js';
import { SpokenHistory } from './spokenHistory.js';
import { VoiceService } from './service.js';
import {
  SPOKEN_HISTORY_MAX, SPOKEN_SOURCES, SPOKEN_UTTERANCE_TOPIC, SPOKEN_UTTERANCES_ROUTE, type SpokenUtterance,
} from './utterance.js';

const line = (n: number, over: Partial<SpokenUtterance> = {}): SpokenUtterance => ({
  type: SPOKEN_UTTERANCE_TOPIC, personaId: 'tovar', replyId: `s${n}`, phraseIndex: 0,
  text: `line ${n}`, startedAt: 1_762_200_000_000 + n, source: 'conversation', ...over,
});

describe('SpokenHistory — every phrase heard, bounded, in memory', () => {
  it('keeps each phrase off the bus, oldest first', () => {
    const bus = new EventBus();
    const history = new SpokenHistory(bus);
    bus.publish(line(1));
    bus.publish(line(2));
    expect(history.recent().map((u) => u.text)).toEqual(['line 1', 'line 2']);
  });

  it('keeps all five sources: filtering is the consumer\'s', () => {
    const bus = new EventBus();
    const history = new SpokenHistory(bus);
    SPOKEN_SOURCES.forEach((source, i) => bus.publish(line(i, { source })));
    expect(history.recent().map((u) => u.source)).toEqual([...SPOKEN_SOURCES]);
  });

  it('ignores every other bus event', () => {
    const bus = new EventBus();
    const history = new SpokenHistory(bus);
    bus.publish({ type: 'persona.state', personaId: 'tovar', state: 'running' });
    expect(history.recent()).toEqual([]);
  });

  it('stays at the cap: past it the oldest leave, and the order holds', () => {
    const bus = new EventBus();
    const history = new SpokenHistory(bus);
    for (let i = 0; i < SPOKEN_HISTORY_MAX + 7; i++) bus.publish(line(i));
    const rows = history.recent(SPOKEN_HISTORY_MAX + 100); // a bigger ask can't see past the cap
    expect(rows.length).toBe(SPOKEN_HISTORY_MAX);
    expect(rows[0]!.text).toBe('line 7');
    expect(rows.at(-1)!.text).toBe(`line ${SPOKEN_HISTORY_MAX + 6}`);
  });

  it('a limit takes the newest rows, still oldest first', () => {
    const bus = new EventBus();
    const history = new SpokenHistory(bus);
    for (let i = 0; i < 5; i++) bus.publish(line(i));
    expect(history.recent(2).map((u) => u.text)).toEqual(['line 3', 'line 4']);
  });

  it.each([[0], [-1], [Number.NaN]])('a limit of %s returns nothing, never the whole ring', (limit) => {
    const bus = new EventBus();
    const history = new SpokenHistory(bus);
    bus.publish(line(1));
    expect(history.recent(limit)).toEqual([]);
  });

  it('a caller cannot change the ring through what it read', () => {
    const bus = new EventBus();
    const history = new SpokenHistory(bus);
    bus.publish(line(1));
    (history.recent() as SpokenUtterance[]).length = 0;
    expect(history.recent().length).toBe(1);
  });

  it('holds nothing across a daemon restart: a new ring starts empty', () => {
    const bus = new EventBus();
    new SpokenHistory(bus);
    bus.publish(line(1));
    expect(new SpokenHistory(new EventBus()).recent()).toEqual([]);
  });
});

describe(`GET ${SPOKEN_UTTERANCES_ROUTE} — the one read`, () => {
  const apps: ReturnType<typeof Fastify>[] = [];
  afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });

  async function setup(count: number) {
    const bus = new EventBus();
    const spoken = new SpokenHistory(bus);
    const app = Fastify();
    apps.push(app);
    installLocalControlGuard(app, { host: '127.0.0.1', port: 3747, panelPort: 1447 });
    await app.register(websocket);
    await voiceRoutes(app, { service: new VoiceService(), spoken });
    await app.ready();
    for (let i = 0; i < count; i++) bus.publish(line(i));
    return app;
  }
  const texts = (body: { utterances: SpokenUtterance[] }) => body.utterances.map((u) => u.text);

  it('answers { utterances } oldest first, with the event\'s own fields', async () => {
    const res = await (await setup(2)).inject(SPOKEN_UTTERANCES_ROUTE);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ utterances: [line(0), line(1)] });
  });

  it('an empty ring is an empty list, not an error', async () => {
    const res = await (await setup(0)).inject(SPOKEN_UTTERANCES_ROUTE);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ utterances: [] });
  });

  it('a limit takes the newest rows, still oldest first', async () => {
    const res = await (await setup(5)).inject(`${SPOKEN_UTTERANCES_ROUTE}?limit=2`);
    expect(texts(res.json())).toEqual(['line 3', 'line 4']);
  });

  it('a limit past the cap reads as the cap', async () => {
    const res = await (await setup(SPOKEN_HISTORY_MAX + 3)).inject(`${SPOKEN_UTTERANCES_ROUTE}?limit=${'9'.repeat(400)}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().utterances.length).toBe(SPOKEN_HISTORY_MAX);
  });

  it.each(['0', '-1', '1.5', 'abc', '', '1e3', 'Infinity', '2&limit=3'])('refuses the limit %j with a 400', async (limit) => {
    const res = await (await setup(2)).inject(`${SPOKEN_UTTERANCES_ROUTE}?limit=${limit}`);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'Invalid limit' });
  });

  it('sits inside the local-control boundary: a foreign origin reads nothing, the panel reads it', async () => {
    const app = await setup(1);
    const foreign = await app.inject({ url: SPOKEN_UTTERANCES_ROUTE, headers: { origin: 'https://untrusted.example' } });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.body).not.toContain('line 0');
    const rebound = await app.inject({ url: SPOKEN_UTTERANCES_ROUTE, headers: { host: 'attacker.example' } });
    expect(rebound.statusCode).toBe(403);
    const panel = await app.inject({ url: SPOKEN_UTTERANCES_ROUTE, headers: { origin: 'http://127.0.0.1:1447', host: '127.0.0.1:3747' } });
    expect(panel.statusCode).toBe(200);
    expect(panel.body).toContain('line 0');
  });

  it('a daemon built without a history has no such route', async () => {
    const app = Fastify();
    apps.push(app);
    await app.register(websocket);
    await voiceRoutes(app, { service: new VoiceService() });
    await app.ready();
    expect((await app.inject(SPOKEN_UTTERANCES_ROUTE)).statusCode).toBe(404);
  });
});
