/**
 * The avatar socket and the companion's body (the one-brain path): the hub hands every `log` telemetry's
 * `ctx` to the body, tells it when the last drawing window leaves, and a move goes down the control channel as an
 * ordinary command, at once, never through the say lane. It also tells the body which registry is a renderer's
 * first, so a renderer that joins beside another is told what it missed.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { AvatarHub } from './hub.js';
import { AvatarChannel } from './avatarChannel.js';
import { CompanionBody } from './body.js';
import { EventBus } from '../core/eventBus.js';
import { SceneEnergy } from '../stream/obs/sceneEnergy.js';
import type { ObsSceneSnapshot } from '@nakama/contracts/obs';

const REGISTRY = { v: 1, actions: [{ name: 'fly_flip', does: 'a flip in the air' }], places: [{ name: 'left', is: 'the left third' }] };

let hub: AvatarHub, body: CompanionBody, channelSends: unknown[];
function join(source: string) {
  const got: Array<Record<string, unknown>> = [];
  const conn = hub.addClient((m) => got.push(JSON.parse(m) as Record<string, unknown>), source);
  return { conn, got };
}
const tel = (conn: ReturnType<typeof join>['conn'], msg: Record<string, unknown>) => hub.onTelemetry(JSON.stringify({ v: 1, ...msg }), conn);

beforeEach(() => {
  channelSends = [];
  body = new CompanionBody({ send: (cmd) => hub.send(cmd) });
  hub = new AvatarHub({ bus: new EventBus(), body });
  hub.attachChannel(new AvatarChannel({ send: (cmd) => { channelSends.push(cmd); hub.broadcast(cmd); } }));
});

describe('the registry and the state come in on `log` telemetry', () => {
  it('a `moveRegistry` and a `dragonState` log line reach the body; an ordinary log line changes nothing', () => {
    const obs = join('overlay');
    tel(obs.conn, { evt: 'log', level: 'info', msg: 'renderer started' });
    expect(body.connected).toBe(false);
    tel(obs.conn, { evt: 'log', level: 'info', msg: 'move: registry 1 actions, 1 places', ctx: { kind: 'moveRegistry', registry: REGISTRY } });
    tel(obs.conn, { evt: 'log', level: 'info', msg: 'move: state left, flying', ctx: { kind: 'dragonState', zone: 'left', activity: 'flying', line: 'left, flying' } });
    expect(body.connected).toBe(true);
    expect(body.state()).toBe('left, flying');
  });

  it('the audio-only desk player is not a body: its lines are not read', () => {
    const desk = join('listen');
    tel(desk.conn, { evt: 'log', level: 'info', msg: 'move: registry', ctx: { kind: 'moveRegistry', registry: REGISTRY } });
    expect(body.connected).toBe(false);
  });

  it('when the last drawing window leaves, the body is not connected; a window that stays keeps it', () => {
    const obs = join('overlay'), studio = join('preview'), desk = join('listen');
    tel(obs.conn, { evt: 'log', level: 'info', msg: 'move: registry', ctx: { kind: 'moveRegistry', registry: REGISTRY } });
    hub.removeClient(studio.conn.id);
    expect(body.connected).toBe(true);
    hub.removeClient(obs.conn.id);
    expect(body.connected).toBe(false);
    expect(desk.got.filter((m) => m.cmd === 'move')).toEqual([]);
  });
});

describe('a renderer that joins while a mapped scene is on', () => {
  const registry = { ...REGISTRY, energies: [{ name: 'idle', is: 'rests' }] };
  const registryLine = { evt: 'log', level: 'info', msg: 'move: registry', ctx: { kind: 'moveRegistry', registry } };
  const BRB: ObsSceneSnapshot = {
    revision: 1, state: 'connected', scene: 'BRB', scenes: ['BRB'], behaviour: 'default', mapping: {}, live: true, recording: false, energies: { BRB: 'idle' },
  };
  const IDLE = { v: 1, cmd: 'move', energy: 'idle' };
  const moves = (r: ReturnType<typeof join>) => r.got.filter((m) => m.cmd === 'move');
  let scenes: SceneEnergy;
  beforeEach(() => {
    scenes = new SceneEnergy({ move: (req, source) => body.move(req, source) });
    body = new CompanionBody({ send: (cmd) => hub.send(cmd), onConnected: () => scenes.bodyConnected() });
    hub = new AvatarHub({ bus: new EventBus(), body });
  });

  it('the second renderer is sent the scene`s energy on its first registry, while the first one stays', () => {
    const preview = join('preview');
    tel(preview.conn, registryLine);
    scenes.apply(BRB);
    expect(moves(preview)).toEqual([IDLE]);
    const obs = join('overlay');
    expect(moves(obs)).toEqual([]);
    tel(obs.conn, registryLine);
    expect(moves(obs)).toEqual([IDLE]);
  });

  it('a registry sent again by a renderer already counted sends nothing', () => {
    const preview = join('preview'), obs = join('overlay');
    tel(preview.conn, registryLine);
    tel(obs.conn, registryLine);
    scenes.apply(BRB);
    tel(preview.conn, registryLine);
    tel(obs.conn, registryLine);
    tel(preview.conn, registryLine);
    expect(moves(preview)).toEqual([IDLE]);
    expect(moves(obs)).toEqual([IDLE]);
  });

  it('a renderer that leaves and comes back is a new one: it is told again, once', () => {
    const preview = join('preview'), obs = join('overlay');
    tel(preview.conn, registryLine);
    tel(obs.conn, registryLine);
    scenes.apply(BRB);
    hub.removeClient(obs.conn.id);
    const back = join('overlay');
    tel(back.conn, registryLine);
    tel(back.conn, registryLine);
    expect(moves(back)).toEqual([IDLE]);
    // A kicked renderer is forgotten the same way.
    hub.kick(back.conn.id);
    const third = join('overlay');
    tel(third.conn, registryLine);
    expect(moves(third)).toEqual([IDLE]);
  });

  it('a first registry that is not kept does not count: the renderer is told on the first one that is', () => {
    const preview = join('preview');
    tel(preview.conn, registryLine);
    scenes.apply(BRB);
    const obs = join('overlay');
    tel(obs.conn, { ...registryLine, ctx: { kind: 'moveRegistry', registry: 'not a registry' } });
    expect(moves(obs)).toEqual([]);
    tel(obs.conn, registryLine);
    expect(moves(obs)).toEqual([IDLE]);
  });

  it('the audio-only desk player joining announces no body', () => {
    const preview = join('preview');
    tel(preview.conn, registryLine);
    scenes.apply(BRB);
    const desk = join('listen');
    tel(desk.conn, registryLine);
    expect(moves(preview)).toEqual([IDLE]);
  });
});

describe('a move goes down the control channel', () => {
  it('as one `{ v: 1, cmd: "move", … }` to every renderer, at once, and never through the say lane', () => {
    const obs = join('overlay');
    tel(obs.conn, { evt: 'log', level: 'info', msg: 'move: registry', ctx: { kind: 'moveRegistry', registry: REGISTRY } });
    hub.send({ v: 1, cmd: 'say', text: 'a line that is speaking', provider: 'web-speech' } as never);
    expect(body.move({ field: 'action', name: 'fly_flip' }, 'brain')).toBe('sent');
    expect(body.move({ field: 'place', name: 'left' }, 'brain')).toBe('sent');
    expect(obs.got.filter((m) => m.cmd === 'move')).toEqual([{ v: 1, cmd: 'move', action: 'fly_flip' }, { v: 1, cmd: 'move', place: 'left' }]);
    expect(channelSends.filter((c) => (c as { cmd: string }).cmd === 'move')).toEqual([]);
    expect(hub.diagnostics().filter((d) => d.dir === 'out' && d.kind === 'move')).toHaveLength(2);
  });

  it('an unknown name never reaches a renderer', () => {
    const obs = join('overlay');
    tel(obs.conn, { evt: 'log', level: 'info', msg: 'move: registry', ctx: { kind: 'moveRegistry', registry: REGISTRY } });
    expect(body.move({ field: 'action', name: 'backflip' }, 'brain')).toBe('unknown action');
    expect(obs.got.filter((m) => m.cmd === 'move')).toEqual([]);
  });
});
