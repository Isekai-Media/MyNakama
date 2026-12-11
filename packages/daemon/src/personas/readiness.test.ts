/**
 * What a persona needs to work (Nakama ships no starter persona): one definition in contracts
 * (`personaReadiness`), served by the daemon at `GET /api/personas/:id/readiness` from the facts only it can read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
vi.mock('../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { personaReadiness, PERSONA_READINESS_PATH, type PersonaReadinessFacts } from '@nakama/contracts/personas';
import { defaultPersonaConfig } from './defaults.js';
import { PersonaStore } from './store.js';
import { USER_BLOCK_CLOSE, USER_BLOCK_OPEN, withUserBlock } from './claudeMd.js';
import { hasPersonality, personasRoutes, type PersonaReadinessDeps } from '../server/routes/personas.js';

const COOLDOWNS = { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 };
const ALL_THERE: PersonaReadinessFacts = { personality: true, brainRefusal: null, voiceInstalled: true, streamer: true };
const persona = (name = 'Tovar') => defaultPersonaConfig('tovar', name, { cooldowns: COOLDOWNS });
const states = (facts: Partial<PersonaReadinessFacts>, p = persona()) =>
  Object.fromEntries(personaReadiness(p, { ...ALL_THERE, ...facts }).rows.map((row) => [row.id, row.state]));

describe('personaReadiness, the one definition', () => {
  it('a persona with a name, a brain that starts and a personality is ready; voice is only recommended', () => {
    const result = personaReadiness(persona(), { ...ALL_THERE, streamer: false });
    expect(result.rows.map((row) => [row.id, row.state])).toEqual([['name', 'ok'], ['brain', 'ok'], ['personality', 'ok'], ['voice', 'recommended']]);
    expect(result.ready).toBe(true);
    expect(result.personaId).toBe('tovar');
  });

  it('each of name, brain and personality, when missing, is a missing row and the persona is not ready', () => {
    expect(states({}, persona('  '))).toMatchObject({ name: 'missing' });
    expect(personaReadiness(persona('  '), ALL_THERE).ready).toBe(false);
    const refused = personaReadiness(persona(), { ...ALL_THERE, brainRefusal: 'No supported AI CLI was found on this computer.' });
    expect(refused.rows.find((row) => row.id === 'brain')).toMatchObject({ state: 'missing', detail: 'No supported AI CLI was found on this computer.' });
    expect(refused.ready).toBe(false);
    expect(states({ personality: false })).toMatchObject({ personality: 'missing' });
    expect(personaReadiness(persona(), { ...ALL_THERE, personality: false }).ready).toBe(false);
  });

  it('voice is a row only when the voice stack is installed: ok once a voice is picked, recommended before', () => {
    expect(states({ voiceInstalled: false })).not.toHaveProperty('voice');
    const voiced = persona();
    voiced.avatar.voice.voiceId = 'pocket:alba';
    expect(states({}, voiced)).toMatchObject({ voice: 'ok' });
    expect(states({})).toMatchObject({ voice: 'recommended' });
  });

  it("the chat reply action is a row for a streamer only, naming the persona's own action", () => {
    expect(states({ streamer: false })).not.toHaveProperty('replyAction');
    const row = personaReadiness(persona(), ALL_THERE).rows.find((r) => r.id === 'replyAction');
    expect(row).toMatchObject({ state: 'ok', detail: 'Streamer.bot posts its replies through the action "Tovar Reply".' });
    const unnamed = persona();
    unnamed.streamerBot.replyActionName = ' ';
    expect(states({}, unnamed)).toMatchObject({ replyAction: 'missing' });
  });

  it('the reply markers are never a row: the daemon gives them to every seat itself', () => {
    expect(personaReadiness(persona(), ALL_THERE).rows.map((row) => row.id)).toEqual(['name', 'brain', 'personality', 'voice', 'replyAction']);
  });
});

describe('hasPersonality', () => {
  it("Nakama's own user block is not a personality; the author's words are", () => {
    expect(hasPersonality('')).toBe(false);
    expect(hasPersonality(withUserBlock('', 'The user is called Sam.'))).toBe(false);
    expect(hasPersonality(`${USER_BLOCK_OPEN}\nline\n${USER_BLOCK_CLOSE}\n\n  \n`)).toBe(false);
    expect(hasPersonality(withUserBlock('## Personality\nDry and warm.\n', 'The user is called Sam.'))).toBe(true);
  });
});

describe('GET /api/personas/:id/readiness', () => {
  let root: string;
  let app: FastifyInstance;
  let store: PersonaStore;
  const facts = { brain: null as string | null, voice: false, streamer: false };
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-readiness-'));
    store = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: COOLDOWNS }) });
    await store.ensureFolder();
    const readiness: PersonaReadinessDeps = {
      personasDir: join(root, 'personas'),
      brainRefusal: async () => facts.brain,
      voiceInstalled: async () => facts.voice,
      streamer: () => facts.streamer,
    };
    app = Fastify();
    await personasRoutes(app, { store, manager: {} as never, readiness });
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
    Object.assign(facts, { brain: null, voice: false, streamer: false });
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  });

  it('a persona just made, with no notes yet: its personality is missing; once its notes say who it is, it is ready', async () => {
    const made = await store.create({ name: 'Tovar' });
    const before = (await app.inject({ method: 'GET', url: PERSONA_READINESS_PATH(made.id) })).json();
    expect(before.ready).toBe(false);
    expect(before.rows.map((r: { id: string; state: string }) => [r.id, r.state])).toEqual([['name', 'ok'], ['brain', 'ok'], ['personality', 'missing']]);
    await writeFile(join(root, 'personas', made.id, 'CLAUDE.md'), withUserBlock('## Personality\nDry and warm.\n', 'The user is called Sam.'), 'utf8');
    expect((await app.inject({ method: 'GET', url: PERSONA_READINESS_PATH(made.id) })).json().ready).toBe(true);
  });

  it("reads each fact from its own source: the gate's refusal, the voice install and the streamer fact", async () => {
    const made = await store.create({ name: 'Brisa' });
    Object.assign(facts, { brain: 'Choose an installed companion brain before starting this persona.', voice: true, streamer: true });
    const body = (await app.inject({ method: 'GET', url: PERSONA_READINESS_PATH(made.id) })).json();
    expect(body.rows.map((r: { id: string; state: string }) => [r.id, r.state])).toEqual(
      [['name', 'ok'], ['brain', 'missing'], ['personality', 'missing'], ['voice', 'recommended'], ['replyAction', 'ok']]);
    expect(body.rows[1].detail).toBe('Choose an installed companion brain before starting this persona.');
  });

  // Rider R2: "the voice option" when the voice stack is installed.
  it('the Voice row: absent with no voice engine, then present and counted among the rows once the engine is installed', async () => {
    const made = await store.create({ name: 'Tovar' });
    await writeFile(join(root, 'personas', made.id, 'CLAUDE.md'), '## Personality\nDry and warm.\n', 'utf8');
    const rows = async () => (await app.inject({ method: 'GET', url: PERSONA_READINESS_PATH(made.id) })).json().rows as Array<{ id: string; state: string }>;

    expect((await rows()).map((r) => r.id)).toEqual(['name', 'brain', 'personality']);
    facts.voice = true; // the engine is installed
    expect((await rows()).map((r) => [r.id, r.state])).toEqual([['name', 'ok'], ['brain', 'ok'], ['personality', 'ok'], ['voice', 'recommended']]);
    const picked = await store.read(made.id);
    await store.update(made.id, { avatar: { ...picked.avatar, voice: { ...picked.avatar.voice, voiceId: 'azelma' } } });
    const body = (await app.inject({ method: 'GET', url: PERSONA_READINESS_PATH(made.id) })).json();
    expect(body.rows).toHaveLength(4);
    expect(body.rows[3]).toMatchObject({ id: 'voice', state: 'ok', label: 'Voice' });
    expect(body.ready).toBe(true);
  });

  it('an unknown persona is a 404', async () => {
    const res = await app.inject({ method: 'GET', url: PERSONA_READINESS_PATH('nobody') });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found', id: 'nobody' });
  });
});
