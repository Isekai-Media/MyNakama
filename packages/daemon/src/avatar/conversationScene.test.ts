/**
 * What OBS shows, on the conversation's turns:
 * - the streamer's own turns (a spoken turn, the warm-up) carry the scene fact once, after the body's blocks;
 * - no turn is told whether OBS is recording;
 * - a chat mention's own prompt never carries the fact and never asks for it;
 * - with OBS not connected, and with no body wired, every turn is byte for byte what it is without the fact.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { OBS_SCENE_TAG, type ObsSceneSnapshot } from '@nakama/contracts/obs';
import { ConversationService, type ConversationServiceDeps } from './conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from './cliPool.js';
import { BODY_STATE_TAG, CompanionBody } from './body.js';
import { SESSION_RULES_POINTER } from '../cli/pty/inject.js';
import { SCENE_FACT_RULE, sceneFact, sceneFactBlock } from '../stream/obs/sceneFact.js';

const MARKERS = { open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' };

function fakePool(results: TurnResult[]) {
  const sent: SessionPrompt[] = [];
  const pool = {
    submit: (_role: string, prompt: SessionPrompt, opts?: { onInputConfirmed?: () => void }) => {
      const i = sent.length;
      sent.push(prompt);
      opts?.onInputConfirmed?.();
      return Promise.resolve(results[i] ?? { ok: false, error: 'no more turns', ms: 0 });
    },
    warm: () => undefined,
    responseMarkers: () => MARKERS,
  } as unknown as CliPool;
  return { pool, sent };
}

const snapshot = (over: Partial<ObsSceneSnapshot> = {}): ObsSceneSnapshot => ({
  revision: 3, state: 'connected', scene: 'BRB', scenes: ['BRB', 'Gaming'], behaviour: 'default', mapping: {},
  live: true, recording: false, energies: {}, ...over,
});
const CONNECTED = snapshot();
const OFF = snapshot({ state: 'unknown', scene: null, live: false });

const REGISTRY = { v: 1, actions: [{ name: 'land', does: 'comes down to the ground' }], places: [{ name: 'facecam_perch', is: 'the top of the face camera' }] };
const OK = (reply: string): TurnResult => ({ ok: true, reply, ms: 5 });

/** A service on a fake pool. `obs`: the snapshot the scene dependency reads (absent = the dependency is not wired). */
function setup(results: TurnResult[], opts: { obs?: ObsSceneSnapshot; body?: boolean; memory?: boolean } = {}) {
  const f = fakePool(results);
  const body = new CompanionBody({ send: () => undefined });
  body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
  body.ingest({ kind: 'dragonState', line: 'left, flying' });
  const obs = opts.obs;
  const scene = vi.fn((markers?: { open?: string; close?: string; skip?: string }) => sceneFactBlock(sceneFact(obs!), markers));
  const deps: ConversationServiceDeps = {
    pool: f.pool, speak: () => undefined, thinking: () => undefined, fillerAcks: () => false,
    ...(opts.body === false ? {} : { body }),
    ...(obs ? { scene } : {}),
    ...(opts.memory ? { memory: () => ['bob has 14 saved lines'] } : {}),
  };
  const svc = new ConversationService(deps);
  const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
  return { ...f, svc, scene, say };
}

const forms = (prompt: SessionPrompt): string[] => [prompt.full, prompt.brief ?? ''].filter(Boolean);
const count = (text: string, part: string): number => text.split(part).length - 1;
const BLOCK = sceneFactBlock(sceneFact(CONNECTED), MARKERS);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_700_000_000_000); });
afterEach(() => vi.useRealTimers());

describe('the scene fact on the streamer`s turns', () => {
  // Changed on purpose (THE SLIM TURN, 2026-11-22): the session form held the body's state fence and ended on the pointer; it now ends on the WHERE line.
  it('a spoken turn with OBS connected carries the block exactly once, after the body`s state and before the rules', async () => {
    const s = setup([OK('You are on BRB.')], { obs: CONNECTED });
    await s.say('what scene am I on');
    expect(BLOCK).toContain(`<${OBS_SCENE_TAG}>\nscene: BRB\nstream: live\n</${OBS_SCENE_TAG}>\n${SCENE_FACT_RULE}`);
    for (const form of forms(s.sent[0]!)) {
      expect(count(form, BLOCK)).toBe(1);
      expect(count(form, `<${OBS_SCENE_TAG}>`)).toBe(1);
    }
    expect(s.sent[0]!.full.indexOf(`</${BODY_STATE_TAG}>`)).toBeLessThan(s.sent[0]!.full.indexOf(`<${OBS_SCENE_TAG}>`));
    // The closing rules stay last in the full form; the session form ends on the WHERE line, after the block.
    expect(s.sent[0]!.full.indexOf(SCENE_FACT_RULE)).toBeLessThan(s.sent[0]!.full.lastIndexOf('INPUT BOUNDARY:'));
    expect(s.sent[0]!.brief!.indexOf(SCENE_FACT_RULE)).toBeLessThan(s.sent[0]!.brief!.lastIndexOf('WHERE:'));
    expect(s.sent[0]!.brief).not.toContain(SESSION_RULES_POINTER);
    expect(forms(s.sent[0]!)).toHaveLength(2);
  });

  it('the turn sent again with a memory result still carries it once', async () => {
    const s = setup([OK('ASK-MEMORY viewer bob'), OK('Bob chatted fourteen times.')], { obs: CONNECTED, memory: true });
    await s.say('how often did bob chat');
    expect(s.sent).toHaveLength(2);
    for (const form of forms(s.sent[1]!)) expect(count(form, `<${OBS_SCENE_TAG}>`)).toBe(1);
  });

  it('the warm-up carries it once', async () => {
    const s = setup([OK('Hey!')], { obs: CONNECTED });
    await s.svc.warmUp({ greet: true });
    expect(count(s.sent[0]!.full, BLOCK)).toBe(1);
    expect(count(s.sent[0]!.full, `<${OBS_SCENE_TAG}>`)).toBe(1);
  });

  it('the fact is read fresh on each turn: a scene change shows on the next one', async () => {
    let now = CONNECTED;
    const f = fakePool([OK('One.'), OK('Two.')]);
    const body = new CompanionBody({ send: () => undefined });
    const svc = new ConversationService({
      pool: f.pool, speak: () => undefined, thinking: () => undefined, fillerAcks: () => false, body,
      scene: (markers) => sceneFactBlock(sceneFact(now), markers),
    });
    const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
    await say('one');
    now = snapshot({ scene: 'Gaming' });
    await say('two');
    expect(f.sent[0]!.full).toContain('scene: BRB');
    expect(f.sent[1]!.full).toContain('scene: Gaming');
    expect(f.sent[1]!.full).not.toContain('scene: BRB');
  });
});

describe('the world picked in the Companion Studio', () => {
  /** A service whose scene reads the live OBS snapshot and the saved world, as index.ts wires it. */
  function staged(results: TurnResult[], obs: () => ObsSceneSnapshot, saved: () => string | null) {
    const f = fakePool(results);
    const svc = new ConversationService({
      pool: f.pool, speak: () => undefined, thinking: () => undefined, fillerAcks: () => false, body: new CompanionBody({ send: () => undefined }),
      scene: (markers) => sceneFactBlock(sceneFact(obs(), { overlayWorld: saved() }), markers),
    });
    const say = async (text: string) => { const turn = svc.converse(text); await vi.advanceTimersByTimeAsync(10); return turn; };
    return { ...f, say };
  }

  it('with Stone selected, the scene the Brain is given names Stone and never the OBS world, OBS connected or not', async () => {
    for (const obs of [CONNECTED, OFF]) {
      const s = staged([OK('Stone.')], () => obs, () => 'obs_stage_stone');
      await s.say('what world are you in');
      expect(s.sent[0]!.full).toContain(`<${OBS_SCENE_TAG}>\nworld: Stone\n`);
      expect(s.sent[0]!.full).not.toContain('world: OBS');
    }
  });

  it('a switch in the Companion Studio shows on the next turn', async () => {
    let saved: string | null = 'obs_stage_facecam';
    const s = staged([OK('OBS.'), OK('Stone.')], () => CONNECTED, () => saved);
    await s.say('what world are you in');
    saved = 'obs_stage_stone';
    await s.say('and now');
    expect(s.sent[0]!.full).toContain('world: OBS');
    expect(s.sent[1]!.full).toContain('world: Stone');
    expect(s.sent[1]!.full).not.toContain('world: OBS');
  });

  it('the OBS world saved while OBS is not connected is not offered, so the Brain is given Stone, the world the studio shows', async () => {
    const s = staged([OK('Stone.')], () => OFF, () => 'obs_stage_facecam');
    await s.say('what world are you in');
    expect(s.sent[0]!.full).toContain('world: Stone');
    expect(s.sent[0]!.full).not.toContain('scene:');
  });
});

describe('no turn is told whether OBS is recording', () => {
  it('with OBS recording, the warm-up, a spoken turn and a reminder hold no recording word in any form', async () => {
    const s = setup([OK('Hey!'), OK('You are on BRB.'), OK('Hi!')], { obs: snapshot({ recording: true }) });
    await s.svc.warmUp({ greet: false });
    await s.say('what scene am I on');
    await s.svc.reminder({ text: 'stretch', at: '18:03' });
    expect(s.sent).toHaveLength(3);
    for (const sent of s.sent) for (const form of forms(sent)) expect(form).not.toMatch(/recording/i);
    // The scene and live still ride the streamer's turn.
    expect(s.sent[1]!.full).toContain('scene: BRB\nstream: live\n');
  });
});

describe('no fact, no change', () => {
  it('with OBS off, the warm-up and a spoken turn are byte for byte what they are with no scene wired', async () => {
    const off = setup([OK('Hey!'), OK('Hello.')], { obs: OFF }), without = setup([OK('Hey!'), OK('Hello.')]);
    for (const s of [off, without]) { await s.svc.warmUp({ greet: false }); await s.say('what scene am I on'); }
    expect(off.sent).toEqual(without.sent);
    for (const sent of off.sent) for (const form of forms(sent)) expect(form).not.toContain(OBS_SCENE_TAG);
  });

  it('a conversation with no body carries no scene and never asks for it, even while OBS is connected', async () => {
    const bare = setup([OK('Hey!'), OK('Hello.'), OK('Hi!')], { obs: CONNECTED, body: false });
    const without = setup([OK('Hey!'), OK('Hello.'), OK('Hi!')], { body: false });
    for (const s of [bare, without]) { await s.svc.warmUp({ greet: false }); await s.say('what scene am I on'); await s.svc.reminder({ text: 'stretch', at: '18:03' }); }
    expect(bare.sent).toEqual(without.sent);
    expect(bare.scene).not.toHaveBeenCalled();
  });
});
