/**
 * The body contract as the daemon holds it: the names come from the contracts package and are written once, the
 * state is read under its neutral kind and under the kind an older page still sends, and who asked for a move is
 * stamped by the daemon's own code, never taken from the request.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import * as contract from '@nakama/contracts/body';
import { BODY_STATE_TAG, COMPANION_KIND_DEFAULT, CompanionBody, MOVE_NAME } from './body.js';

const REGISTRY = {
  v: 1,
  actions: [{ name: 'walk', does: 'walks along the ground' }],
  places: [{ name: 'left', is: 'the left third of the ground' }],
};

let sent: unknown[], body: CompanionBody;
beforeEach(() => {
  sent = [];
  body = new CompanionBody({ send: (cmd) => sent.push(cmd) });
  body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
  for (const fn of Object.values(log)) fn.mockClear();
});

describe('the names of the body contract', () => {
  it('the name pattern and the default kind are the contract`s own, not a second copy', () => {
    expect(MOVE_NAME).toBe(contract.MOVE_NAME);
    expect(COMPANION_KIND_DEFAULT).toBe(contract.COMPANION_KIND_DEFAULT);
  });

  it('the default kind names no species, and the brief of a body nobody named says so', () => {
    expect(contract.COMPANION_KIND_DEFAULT).toBe('companion');
    const page = body.page();
    expect(page).toContain('you are a companion that lives on');
    expect(page).not.toContain('dragon');
  });

  it('a body that names its kind is called that in the brief', () => {
    const named = new CompanionBody({ send: () => undefined, kind: () => 'dragon' });
    named.ingest({ kind: 'moveRegistry', registry: REGISTRY });
    expect(named.page()).toContain('you are a dragon, a companion that lives on');
  });
});

describe('the state line off the avatar socket', () => {
  it('is read under the neutral kind', () => {
    expect(contract.BODY_STATE_KIND).toBe('bodyState');
    body.ingest({ kind: 'bodyState', line: 'left, walking' });
    expect(body.stateBlock()).toContain(`<${BODY_STATE_TAG}>`);
    expect(body.stateBlock()).toContain('left, walking');
  });

  it('is still read under the kind an older page sends', () => {
    expect(contract.LEGACY_BODY_STATE_KIND).toBe('dragonState');
    body.ingest({ kind: 'dragonState', line: 'left, flying' });
    expect(body.stateBlock()).toContain('left, flying');
  });

  it('the two kinds are one state: the later line replaces the earlier, whichever kind carried it', () => {
    body.ingest({ kind: 'dragonState', line: 'left, flying' });
    body.ingest({ kind: 'bodyState', line: 'left, resting' });
    expect(body.stateBlock()).toContain('left, resting');
    expect(body.stateBlock()).not.toContain('left, flying');
  });

  it('any other kind is not a state', () => {
    body.ingest({ kind: 'companionState', line: 'left, flying' });
    expect(body.stateBlock()).not.toContain('left, flying');
  });
});

describe('who asked for a move', () => {
  it('is one of the contract`s four sources', () => {
    expect([...contract.MOVE_SOURCES]).toEqual(['brain', 'scene', 'tool', 'agent']);
  });

  it('is stamped by the caller`s code path and goes in the log line, while the command on the wire is unchanged', () => {
    expect(body.move({ field: 'action', name: 'walk' }, 'tool')).toBe('sent');
    expect(sent).toEqual([{ v: 1, cmd: 'move', action: 'walk' }]);
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({ evt: 'move.sent', source: 'tool' }), expect.any(String));
  });

  it('a brain move logs no source', () => {
    expect(body.move({ field: 'action', name: 'walk' }, 'brain')).toBe('sent');
    expect(log.info.mock.calls.map((c) => c[0])).toEqual([{ evt: 'move.sent', field: 'action', name: 'walk' }]);
  });

  it('a call that names no source is refused: there is no default', () => {
    const unsourced = body.move as unknown as (req: contract.MoveRequest) => string;
    expect(unsourced.call(body, { field: 'action', name: 'walk' })).toBe('carries a source');
    expect(sent).toEqual([]);
  });

  it('a request that arrives already carrying a source is refused: nothing is sent, whatever the source says', () => {
    for (const forged of ['brain', 'tool', 'scene', 'streamer', '', null, undefined]) {
      const req = { field: 'action', name: 'walk', source: forged } as unknown as contract.MoveRequest;
      expect(body.move(req, 'brain')).toBe('carries a source');
      expect(body.move(req, 'tool')).toBe('carries a source');
    }
    expect(sent).toEqual([]);
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ evt: 'move.dropped', why: 'carries a source' }), expect.any(String));
  });

  it('a source that is not one of the three is refused the same way', () => {
    expect(body.move({ field: 'action', name: 'walk' }, 'viewer' as unknown as contract.MoveSource)).toBe('carries a source');
    expect(sent).toEqual([]);
  });

  it('a scene`s request is not the brain`s: it is sent and logged, and never shown to the brain as a move it asked for', () => {
    body.ingest({ kind: 'moveRegistry', registry: { ...REGISTRY, energies: [{ name: 'idle', is: 'rests' }] } });
    expect(body.move({ field: 'energy', name: 'idle' }, 'scene')).toBe('sent');
    expect(sent).toEqual([{ v: 1, cmd: 'move', energy: 'idle' }]);
    expect(log.info).toHaveBeenCalledWith({ evt: 'move.sent', field: 'energy', name: 'idle', source: 'scene' }, expect.any(String));
    expect(body.stateBlock()).not.toContain('last move asked');
    // One the body cannot play is dropped and logged with its source, and is not shown to the brain either.
    expect(body.move({ field: 'energy', name: 'frantic' }, 'scene')).toBe('unknown energy');
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ evt: 'move.dropped', why: 'unknown energy', source: 'scene' }), expect.any(String));
    expect(body.stateBlock()).not.toContain('last move asked');
  });

  it('a scene`s request leaves what the brain last asked, and its answer, as they were', () => {
    const energies = [{ name: 'idle', is: 'rests' }];
    body.ingest({ kind: 'moveRegistry', registry: { ...REGISTRY, energies } });
    body.move({ field: 'action', name: 'walk' }, 'brain');
    body.move({ field: 'energy', name: 'idle' }, 'scene');
    // The renderer answers the scene's energy first, then the brain's walk: only the walk is the brain's.
    body.ingest({ kind: 'moveAnswer', field: 'energy', name: 'idle', outcome: 'accepted' });
    expect(body.stateBlock()).not.toContain('last move asked');
    body.ingest({ kind: 'moveAnswer', field: 'action', name: 'walk', outcome: 'accepted' });
    expect(body.stateBlock()).toContain('last move asked: action walk; accepted');
  });

  it('a body is announced when its registry arrives, and again only after it left', () => {
    const connected = vi.fn();
    const fresh = new CompanionBody({ send: () => undefined, onConnected: connected });
    fresh.ingest({ kind: 'moveRegistry', registry: REGISTRY });
    fresh.ingest({ kind: 'moveRegistry', registry: REGISTRY });
    expect(connected).toHaveBeenCalledTimes(1);
    // A second registry in the contract shape is kept like the first: nothing is logged as refused.
    expect(log.warn).not.toHaveBeenCalled();
    fresh.disconnected();
    fresh.ingest({ kind: 'moveRegistry', registry: REGISTRY });
    expect(connected).toHaveBeenCalledTimes(2);
    expect(log.warn).not.toHaveBeenCalled();
    // One outside the contract shape is not kept, and that is the only thing the warning says.
    fresh.ingest({ kind: 'moveRegistry', registry: { v: 1, actions: 'walk' } });
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith({ evt: 'body.registry-refused' }, expect.any(String));
    expect(connected).toHaveBeenCalledTimes(2);
  });

  it('a registry from a renderer that just joined announces the body again, though one was already there', () => {
    const connected = vi.fn();
    const fresh = new CompanionBody({ send: () => undefined, onConnected: connected });
    expect(fresh.ingest({ kind: 'moveRegistry', registry: REGISTRY }, true)).toBe(true);
    expect(connected).toHaveBeenCalledTimes(1);
    expect(fresh.ingest({ kind: 'moveRegistry', registry: REGISTRY }, true)).toBe(true);
    expect(connected).toHaveBeenCalledTimes(2);
    // A registry that is not kept announces nothing, whoever sent it; a state line is not a registry.
    expect(fresh.ingest({ kind: 'moveRegistry', registry: null }, true)).toBe(false);
    expect(fresh.ingest({ kind: 'bodyState', line: 'left, walking' }, true)).toBe(false);
    expect(connected).toHaveBeenCalledTimes(2);
  });

  it('a refused source is not shown to the brain as its own last move', () => {
    body.move({ field: 'action', name: 'walk', source: 'tool' } as unknown as contract.MoveRequest, 'brain');
    expect(body.stateBlock()).not.toContain('last move asked');
  });
});
