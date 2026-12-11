/** The studio and its OBS preview talk by window messages; only well-formed ones are acted on. */
import { describe, expect, it } from 'vitest';
import { NOTHING, PREVIEW_CHANNEL, STUDIO_OPS, readFromPreview, readStudioOp, readToPreview } from './previewBridge.ts';
import { STUDIO_OP_NAMES } from '@nakama/contracts/avatar';

const msg = (m: Record<string, unknown>) => ({ channel: PREVIEW_CHANNEL, ...m });

describe('audition identity and capability', () => {
  it('keeps the bounded identity and voice on requests and settlements, never on the OBS control route', () => {
    const request = msg({ op: 'audition', session: 'frame-1', request: 2, text: 'sample', voice: { voice: 'marius' } });
    expect(readToPreview(request)).toEqual(request);
    expect(readStudioOp(request)).toBeNull();
    const settled = msg({ op: 'auditionSettled', session: 'frame-1', request: 2, outcome: 'settled' });
    expect(readFromPreview(settled)).toEqual(settled);
    expect(readFromPreview(msg({ op: 'ready', can: { say: true }, auditionSession: 'frame-1' }))).toMatchObject({ auditionSession: 'frame-1' });
    expect(readFromPreview(msg({ op: 'ready', can: { say: true } }))).not.toHaveProperty('auditionSession');
  });
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1', null])('rejects invalid request identity %j in both directions', request => {
    expect(readToPreview(msg({ op: 'audition', session: 'frame-1', request, text: 'sample' }))).toBeNull();
    expect(readFromPreview(msg({ op: 'auditionSettled', session: 'frame-1', request, outcome: 'settled' }))).toBeNull();
  });
  it.each(['', 'x'.repeat(65), '<script>', null])('rejects invalid session %j', session => {
    expect(readToPreview(msg({ op: 'audition', session, request: 1, text: 'sample' }))).toBeNull();
    expect(readFromPreview(msg({ op: 'auditionSettled', session, request: 1, outcome: 'settled' }))).toBeNull();
  });
});

describe('readToPreview', () => {
  it('a hello asks the preview what it can do', () => {
    expect(readToPreview(msg({ op: 'hello', extra: 1 }))).toEqual(msg({ op: 'hello' }));
  });

  it('plays a clip by its plain name', () => {
    expect(readToPreview(msg({ op: 'play', clip: 'tail_flick' }))).toEqual(msg({ op: 'play', clip: 'tail_flick' }));
    for (const clip of ['../x', 'a b', '', 'x'.repeat(65), 7]) expect(readToPreview(msg({ op: 'play', clip }))).toBeNull();
  });

  it('sets an hour of the day, or null to follow the clock', () => {
    expect(readToPreview(msg({ op: 'hour', hour: 18.5 }))).toEqual(msg({ op: 'hour', hour: 18.5 }));
    expect(readToPreview(msg({ op: 'hour', hour: null }))).toEqual(msg({ op: 'hour', hour: null }));
    for (const hour of [-1, 24, Number.NaN, '6', undefined]) expect(readToPreview(msg({ op: 'hour', hour }))).toBeNull();
  });

  it('a voice sample: the text is cut, and only plain voice fields are kept', () => {
    const said = readToPreview(msg({ op: 'say', text: 'h'.repeat(400), voice: { provider: 'local', voice: 'af_heart', rate: 1.5, fx: '<script>', pitch: 'x' } }));
    expect(said).toMatchObject({ op: 'say', voice: { provider: 'local', voice: 'af_heart', rate: 1.5 } });
    expect(said && 'text' in said ? said.text.length : 0).toBe(280);
    expect(said && 'voice' in said ? said.voice : {}).not.toHaveProperty('fx');
    expect(readToPreview(msg({ op: 'say', text: '   ' }))).toBeNull();
  });

  it('anything else is dropped: another channel, an unknown op, not an object', () => {
    expect(readToPreview({ channel: 'other', op: 'play', clip: 'a' })).toBeNull();
    expect(readToPreview(msg({ op: 'eval', code: 'x' }))).toBeNull();
    expect(readToPreview('play')).toBeNull();
    expect(readToPreview(null)).toBeNull();
  });
});

describe('the showcase', () => {
  it('the studio turns it on or off; anything but a plain boolean is dropped', () => {
    expect(readToPreview(msg({ op: 'showcase', on: true }))).toEqual(msg({ op: 'showcase', on: true }));
    expect(readToPreview(msg({ op: 'showcase', on: false }))).toEqual(msg({ op: 'showcase', on: false }));
    expect(readToPreview(msg({ op: 'showcase', on: 'yes' }))).toBeNull();
  });

  it('the preview reports its readout: four numbers and whether it runs; a broken one is dropped', () => {
    const r = { running: true, fps: 30, behavioursPerMinute: 18, workMsPerSecond: 12 };
    expect(readFromPreview(msg({ op: 'readout', ...r }))).toEqual(msg({ op: 'readout', ...r }));
    expect(readFromPreview(msg({ op: 'readout', ...r, fps: 'fast' }))).toBeNull();
    expect(readFromPreview(msg({ op: 'readout', ...r, workMsPerSecond: -1 }))).toBeNull();
  });

  it('the preview reports a load stage: its state, real progress and a reason on failure; anything else is dropped', () => {
    expect(readFromPreview(msg({ op: 'load', stage: 'model', state: 'progress', loaded: 1024, total: 4096, unit: 'bytes', extra: 1 })))
      .toEqual(msg({ op: 'load', stage: 'model', state: 'progress', loaded: 1024, total: 4096, unit: 'bytes' }));
    expect(readFromPreview(msg({ op: 'load', stage: 'animations', state: 'done' }))).toEqual(msg({ op: 'load', stage: 'animations', state: 'done' }));
    expect(readFromPreview(msg({ op: 'load', stage: 'stage', state: 'failed', error: 'world missing' }))).toEqual(msg({ op: 'load', stage: 'stage', state: 'failed', error: 'world missing' }));
    expect(readFromPreview(msg({ op: 'load', stage: 'model', state: 'failed', error: 'x'.repeat(900) }))).toMatchObject({ error: 'x'.repeat(300) });
    for (const bad of [{ stage: 'app', state: 'done' }, { stage: 'model', state: 'maybe' }, { stage: 'model', state: 'progress', loaded: -1 }, { stage: 'model', state: 'progress', loaded: 5, total: Number.NaN }, { stage: 'model', state: 'progress', loaded: 5, unit: 'frames' }]) {
      expect(readFromPreview(msg({ op: 'load', ...bad }))).toBeNull();
    }
    expect(readFromPreview(msg({ op: 'ready', can: { load: true } }))).toMatchObject({ can: { load: true } });
    expect(readFromPreview(msg({ op: 'ready', can: {} }))).toMatchObject({ can: { load: false } });
  });

  it('the preview reports the reaction it played: an event and a variant by plain names; anything else is dropped', () => {
    expect(readFromPreview(msg({ op: 'reaction', event: 'follow', variant: 'event_follow_curious_welcome', extra: 1 })))
      .toEqual(msg({ op: 'reaction', event: 'follow', variant: 'event_follow_curious_welcome' }));
    expect(readFromPreview(msg({ op: 'reaction', event: 'bogus', variant: 'peek' }))).toBeNull();
    for (const variant of ['../x', '', 'a b', 'x'.repeat(65), 3]) expect(readFromPreview(msg({ op: 'reaction', event: 'raid', variant }))).toBeNull();
  });
});

describe('the spot op (C7)', () => {
  it('asks for a spot by its id or kind, with no settle or a perch or an edge-sit', () => {
    expect(readToPreview(msg({ op: 'spot', spot: 'lookout' }))).toEqual(msg({ op: 'spot', spot: 'lookout' }));
    expect(readToPreview(msg({ op: 'spot', spot: 'acacia_branch-2', settle: 'perch' }))).toEqual(msg({ op: 'spot', spot: 'acacia_branch-2', settle: 'perch' }));
    expect(readToPreview(msg({ op: 'spot', spot: 'peek', settle: 'edge_sit', extra: 1 }))).toEqual(msg({ op: 'spot', spot: 'peek', settle: 'edge_sit' }));
  });

  it('an unknown settle is refused, never dropped to a plain visit', () => {
    for (const settle of ['hover', 'PERCH', '', 1, null]) expect(readToPreview(msg({ op: 'spot', spot: 'lookout', settle }))).toBeNull();
  });

  it('a spot that is not a plain name is refused', () => {
    for (const spot of ['../x', 'a b', '', 'x'.repeat(65), 7, undefined, '<img>']) expect(readToPreview(msg({ op: 'spot', spot }))).toBeNull();
  });

  it('the preview advertises can.spot; anything not plainly true is false', () => {
    expect(readFromPreview(msg({ op: 'ready', can: { spot: true } }))).toMatchObject({ can: { spot: true } });
    expect(readFromPreview(msg({ op: 'ready', can: { spot: 'yes' } }))).toMatchObject({ can: { spot: false } });
    expect(NOTHING.spot).toBe(false);
  });
});

describe('the fly op (a directed flight to a point and a height)', () => {
  it('reads a world x and a height above the floor, dropping anything else', () => {
    expect(readToPreview(msg({ op: 'fly', x: -2.5, height: 1.25 }))).toEqual(msg({ op: 'fly', x: -2.5, height: 1.25 }));
    expect(readToPreview(msg({ op: 'fly', x: 0, height: 0, extra: 'x' }))).toEqual(msg({ op: 'fly', x: 0, height: 0 }));
    expect(readToPreview(msg({ op: 'fly', x: 1e6, height: 1e6 }))).toEqual(msg({ op: 'fly', x: 1e6, height: 1e6 }));
  });

  it('without z the message reads exactly as before: no z key appears', () => {
    const read = readToPreview(msg({ op: 'fly', x: 2, height: 1 }));
    expect(read).toEqual(msg({ op: 'fly', x: 2, height: 1 }));
    expect(read && 'z' in read).toBe(false);
    expect(readToPreview(msg({ op: 'fly', x: 2, height: 1, z: undefined }))).toEqual(msg({ op: 'fly', x: 2, height: 1 }));
  });

  it('reads an optional finite depth z (round 9), dropping anything else', () => {
    expect(readToPreview(msg({ op: 'fly', x: 0, height: 0, z: 9, extra: 'x' }))).toEqual(msg({ op: 'fly', x: 0, height: 0, z: 9 }));
    expect(readToPreview(msg({ op: 'fly', x: -1, height: 2, z: -4.5 }))).toEqual(msg({ op: 'fly', x: -1, height: 2, z: -4.5 }));
    expect(readToPreview(msg({ op: 'fly', x: -1, height: 2, z: 0 }))).toEqual(msg({ op: 'fly', x: -1, height: 2, z: 0 }));
  });

  it('a bad z (NaN, Infinity, a string, null, an array, an object) reads the whole message as null', () => {
    const badZ = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '3', null, [3], { z: 3 }, true];
    for (const z of badZ) expect(readToPreview(msg({ op: 'fly', x: 1, height: 1, z }))).toBeNull();
  });

  it('NaN, Infinity, a negative height, a string or a missing field read as null', () => {
    const bad = [
      { x: Number.NaN, height: 1 }, { x: 1, height: Number.NaN },
      { x: Number.POSITIVE_INFINITY, height: 1 }, { x: 1, height: Number.NEGATIVE_INFINITY },
      { x: 1, height: -0.01 }, { x: '1', height: 1 }, { x: 1, height: '2' },
      { height: 1 }, { x: 1 }, {}, { x: null, height: 1 }, { x: 1, height: [2] },
    ];
    for (const fields of bad) expect(readToPreview(msg({ op: 'fly', ...fields }))).toBeNull();
  });

  it('the preview advertises can.fly; anything not plainly true is false', () => {
    expect(readFromPreview(msg({ op: 'ready', can: { fly: true } }))).toMatchObject({ can: { fly: true } });
    expect(readFromPreview(msg({ op: 'ready', can: { fly: 1 } }))).toMatchObject({ can: { fly: false } });
    expect(readFromPreview(msg({ op: 'ready', can: {} }))).toMatchObject({ can: { fly: false } });
    expect(NOTHING.fly).toBe(false);
  });
});

describe('the camera ops (the studio orbits, pans and dollies the preview camera; session only)', () => {
  it('a move carries any of an orbit, a pan and a dolly; extra fields are dropped', () => {
    expect(readToPreview(msg({ op: 'camera', orbit: [0.1, -0.2] }))).toEqual(msg({ op: 'camera', orbit: [0.1, -0.2] }));
    expect(readToPreview(msg({ op: 'camera', pan: [-40, 12.5], extra: 1 }))).toEqual(msg({ op: 'camera', pan: [-40, 12.5] }));
    expect(readToPreview(msg({ op: 'camera', dolly: 0.8 }))).toEqual(msg({ op: 'camera', dolly: 0.8 }));
    expect(readToPreview(msg({ op: 'camera', orbit: [0, 0.1], pan: [1, 2], dolly: 1.2 }))).toEqual(msg({ op: 'camera', orbit: [0, 0.1], pan: [1, 2], dolly: 1.2 }));
  });

  it('a move with nothing in it, or any part out of shape or out of bounds, refuses the whole message', () => {
    const bad = [
      {}, { orbit: [0.1] }, { orbit: [0.1, 0.2, 0.3] }, { orbit: [Number.NaN, 0] }, { orbit: [4, 0] }, { orbit: '0.1,0.2' },
      { pan: [1, Number.POSITIVE_INFINITY] }, { pan: [9000, 0] }, { pan: { x: 1, y: 2 } },
      { dolly: 0 }, { dolly: -1 }, { dolly: 0.05 }, { dolly: 11 }, { dolly: '1' },
      { orbit: [0.1, 0.1], dolly: 0 }, { pan: [1, 1], orbit: [1] },
    ];
    for (const fields of bad) expect(readToPreview(msg({ op: 'camera', ...fields }))).toBeNull();
  });

  it('the reset takes no fields: back to the overlay\'s true frame', () => {
    expect(readToPreview(msg({ op: 'cameraReset', orbit: [1, 1] }))).toEqual(msg({ op: 'cameraReset' }));
  });

  it('the preview advertises can.camera; anything not plainly true is false', () => {
    expect(readFromPreview(msg({ op: 'ready', can: { camera: true } }))).toMatchObject({ can: { camera: true } });
    expect(readFromPreview(msg({ op: 'ready', can: { camera: 'yes' } }))).toMatchObject({ can: { camera: false } });
    expect(NOTHING.camera).toBe(false);
  });
});

describe('readFromPreview', () => {
  it('reads what the preview can do; anything not plainly true is false', () => {
    expect(readFromPreview(msg({ op: 'ready', can: { play: true, hour: 'yes', say: true, showcase: true } }))).toMatchObject({ op: 'ready', can: { play: true, hour: false, say: true, showcase: true } });
    expect(readFromPreview(msg({ op: 'ready' }))).toBeNull();
    expect(readFromPreview({ op: 'ready', can: {} })).toBeNull();
  });
});

describe('the engine state (contract R1)', () => {
  const good = {
    energy: 'lively',
    clip: 'fly_forward',
    idlePhase: null,
    reactions: { playing: { kind: 'follow', variant: 'event_follow_shy_return' }, pending: ['raid', 'cheer'], cooldownLeft: { follow: 3.4, raid: 0 }, dropped: 2, expired: 1 },
    lastManeuver: { clip: 'fly_roll', ok: false, reason: 'no-room' },
  };

  it('reads the energy, the clip, the idle phase, the queue and the last maneuver', () => {
    expect(readFromPreview(msg({ op: 'state', ...good }))).toEqual({ channel: PREVIEW_CHANNEL, op: 'state', ...good });
    const asleep = { ...good, idlePhase: 'sleep', reactions: { ...good.reactions, playing: null }, lastManeuver: null };
    expect(readFromPreview(msg({ op: 'state', ...asleep }))).toMatchObject({ idlePhase: 'sleep', lastManeuver: null, reactions: { playing: null } });
    const flew = { ...good, lastManeuver: { clip: 'fly_flip', ok: true } };
    expect(readFromPreview(msg({ op: 'state', ...flew }))).toMatchObject({ lastManeuver: { clip: 'fly_flip', ok: true } });
  });

  it('reads where a v2 companion is on the frame (and an engine without it reads as before)', () => {
    const stage = { where: 'outside', edge: 'right', away: 'out' };
    expect(readFromPreview(msg({ op: 'state', ...good, stage }))).toEqual({ channel: PREVIEW_CHANNEL, op: 'state', ...good, stage });
    expect(readFromPreview(msg({ op: 'state', ...good, stage: { where: 'inside', edge: null, away: null, extra: 1 } }))).toMatchObject({ stage: { where: 'inside', edge: null, away: null } });
    expect(readFromPreview(msg({ op: 'state', ...good }))).not.toHaveProperty('stage');
  });

  it('drops extra fields, and a maneuver reason is kept only on a refusal', () => {
    const read = readFromPreview(msg({ op: 'state', ...good, extra: 'x', lastManeuver: { clip: 'fly_roll', ok: true, reason: 'busy' } }));
    expect(read).not.toHaveProperty('extra');
    expect(read).toMatchObject({ lastManeuver: { clip: 'fly_roll', ok: true } });
    expect((read as { lastManeuver: object }).lastManeuver).not.toHaveProperty('reason');
  });

  it.each([
    ['an unknown idle phase', { idlePhase: 'nap' }],
    ['an energy that is not a plain name', { energy: '<b>' }],
    ['a clip that is not a plain name', { clip: 'fly forward!' }],
    ['a negative cooldown', { reactions: { ...good.reactions, cooldownLeft: { follow: -1 } } }],
    ['an infinite cooldown', { reactions: { ...good.reactions, cooldownLeft: { follow: Infinity } } }],
    ['a count that is not a whole number', { reactions: { ...good.reactions, dropped: 1.5 } }],
    ['a pending entry that is not a plain name', { reactions: { ...good.reactions, pending: ['raid', 7] } }],
    ['a playing reaction without its variant', { reactions: { ...good.reactions, playing: { kind: 'follow' } } }],
    ['a maneuver without its ok', { lastManeuver: { clip: 'fly_roll' } }],
    ['no reactions at all', { reactions: undefined }],
    ['a frame place it does not know', { stage: { where: 'nearby', edge: null, away: null } }],
    ['a frame edge it does not know', { stage: { where: 'outside', edge: 'bottom', away: null } }],
    ['an away state it does not know', { stage: { where: 'outside', edge: 'left', away: 'gone' } }],
    ['a stage part that is not an object', { stage: 'inside' }],
  ])('%s refuses the whole state', (_label, bad) => {
    expect(readFromPreview(msg({ op: 'state', ...good, ...bad }))).toBeNull();
  });

  it('a queue longer than the engine can hold is refused (bounded data)', () => {
    expect(readFromPreview(msg({ op: 'state', ...good, reactions: { ...good.reactions, pending: Array(33).fill('raid') } }))).toBeNull();
  });

  it('the preview advertises can.state; anything not plainly true is false', () => {
    expect(readFromPreview(msg({ op: 'ready', can: { state: true } }))).toMatchObject({ can: { state: true } });
    expect(readFromPreview(msg({ op: 'ready', can: { state: 1 } }))).toMatchObject({ can: { state: false } });
    expect(NOTHING.state).toBe(false);
  });
});

describe('the shadow op (the stage shadow of this world, on or off)', () => {
  it('the studio turns it on or off; anything but a plain boolean is dropped', () => {
    expect(readToPreview(msg({ op: 'shadow', on: false }))).toEqual({ channel: PREVIEW_CHANNEL, op: 'shadow', on: false });
    expect(readToPreview(msg({ op: 'shadow', on: true }))).toEqual({ channel: PREVIEW_CHANNEL, op: 'shadow', on: true });
    expect(readToPreview(msg({ op: 'shadow', on: 'off' }))).toBeNull();
    expect(readToPreview(msg({ op: 'shadow' }))).toBeNull();
  });

  it('the preview advertises can.shadow; anything not plainly true is false', () => {
    expect(readFromPreview(msg({ op: 'ready', can: { shadow: true } }))).toMatchObject({ can: { shadow: true } });
    expect(readFromPreview(msg({ op: 'ready', can: { shadow: 1 } }))).toMatchObject({ can: { shadow: false } });
    expect(NOTHING.shadow).toBe(false);
  });
});

describe('the facecamRect op (the streamer frames their face cam on the preview)', () => {
  const canvasPx = { w: 2560, h: 1440 };
  it('carries a rectangle in canvas pixels with its canvas, or null for the world default', () => {
    expect(readToPreview(msg({ op: 'facecamRect', rect: { x: 1, y: 2, w: 300, h: 200, extra: 1 }, canvasPx }))).toEqual({ channel: PREVIEW_CHANNEL, op: 'facecamRect', rect: { x: 1, y: 2, w: 300, h: 200 }, canvasPx });
    expect(readToPreview(msg({ op: 'facecamRect', rect: null, canvasPx }))).toEqual({ channel: PREVIEW_CHANNEL, op: 'facecamRect', rect: null, canvasPx });
  });

  it('a rectangle or canvas out of shape refuses the whole message', () => {
    for (const rect of [{ x: 1, y: 2, w: 0, h: 200 }, { x: 1, y: 2, w: 300 }, { x: Number.NaN, y: 2, w: 300, h: 200 }, 'box', undefined]) {
      expect(readToPreview(msg({ op: 'facecamRect', rect, canvasPx }))).toBeNull();
    }
    for (const c of [{ w: 0, h: 1440 }, { w: 2560 }, null]) expect(readToPreview(msg({ op: 'facecamRect', rect: null, canvasPx: c }))).toBeNull();
  });

  it('the preview advertises can.facecam; anything not plainly true is false', () => {
    expect(readFromPreview(msg({ op: 'ready', can: { facecam: true } }))).toMatchObject({ can: { facecam: true } });
    expect(readFromPreview(msg({ op: 'ready', can: { facecam: 'yes' } }))).toMatchObject({ can: { facecam: false } });
    expect(NOTHING.facecam).toBe(false);
  });
});

describe('the dormant op (one dragon source: the studio rests its own preview while OBS holds the source)', () => {
  it('on or off, a plain boolean only', () => {
    expect(readToPreview(msg({ op: 'dormant', on: true }))).toEqual({ channel: PREVIEW_CHANNEL, op: 'dormant', on: true });
    expect(readToPreview(msg({ op: 'dormant', on: 1 }))).toBeNull();
  });
});

describe('the broadcastAudio op (the spoken reply plays once: the preview speaks only while no OBS page is connected)', () => {
  it('on or off, a plain boolean only', () => {
    expect(readToPreview(msg({ op: 'broadcastAudio', on: true }))).toEqual({ channel: PREVIEW_CHANNEL, op: 'broadcastAudio', on: true });
    expect(readToPreview(msg({ op: 'broadcastAudio', on: false }))).toEqual({ channel: PREVIEW_CHANNEL, op: 'broadcastAudio', on: false });
    expect(readToPreview(msg({ op: 'broadcastAudio', on: 'yes' }))).toBeNull();
  });

  it('is never a studio op: the OBS page\u2019s own audio is not the studio\u2019s to set', () => {
    expect(readStudioOp({ op: 'broadcastAudio', on: false })).toBeNull();
  });
});

describe('StudioOp (one dragon source: the studio drives the OBS dragon through the daemon)', () => {
  it('is the preview ops less hello, say and dormant, plus world: the daemon relays exactly these names', () => {
    expect([...STUDIO_OPS].sort()).toEqual([...STUDIO_OP_NAMES].sort());
  });

  it('reads a preview op without its channel, by the same field rules', () => {
    expect(readStudioOp({ op: 'play', clip: 'stand_idle' })).toEqual({ op: 'play', clip: 'stand_idle' });
    expect(readStudioOp({ op: 'hour', hour: 30 })).toBeNull();
    expect(readStudioOp({ op: 'facecamRect', rect: null, canvasPx: { w: 1920, h: 1080 } })).toEqual({ op: 'facecamRect', rect: null, canvasPx: { w: 1920, h: 1080 } });
  });

  it('a world by its folder name, or null for the plain stage; never a path', () => {
    expect(readStudioOp({ op: 'world', world: 'obs_stage_wood' })).toEqual({ op: 'world', world: 'obs_stage_wood' });
    expect(readStudioOp({ op: 'world', world: null })).toEqual({ op: 'world', world: null });
    for (const world of ['../x', '', 7, undefined]) expect(readStudioOp({ op: 'world', world })).toBeNull();
  });

  it('hello, say and dormant are never studio ops (a voice audition never speaks on stream)', () => {
    for (const op of [{ op: 'hello' }, { op: 'say', text: 'hi', voice: {} }, { op: 'dormant', on: true }, 'play', null]) expect(readStudioOp(op)).toBeNull();
  });
});
