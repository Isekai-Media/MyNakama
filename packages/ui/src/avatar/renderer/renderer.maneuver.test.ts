// M1's renderer line: the daemon's `maneuver` command (the app's CmdManeuver) reaches this renderer's stage, on every
// page (the OBS source behaves the same as the preview; only the preview reads the answer back, through R1). Run with a
// stand-in renderer, the renderer suites' way.
import { it, expect, vi } from 'vitest';
import { AvatarRenderer } from './renderer.ts';
import type { AvatarCommand } from '../../api/avatar.ts';

it('a maneuver command asks the stage for that clip, once, and wakes the frames', () => {
  for (const clip of ['fly_roll', 'fly_flip'] as const) {
    const s = { wakeFrames: vi.fn(), stageHost: { maneuver: vi.fn(() => ({ ok: false, reason: 'no-room' })) } };
    const cmd: AvatarCommand = { v: 1, cmd: 'maneuver', clip };
    AvatarRenderer.prototype.handleCommand.call(s as unknown as AvatarRenderer, cmd);
    expect(s.stageHost.maneuver).toHaveBeenCalledTimes(1);
    expect(s.stageHost.maneuver).toHaveBeenCalledWith(clip);
    expect(s.wakeFrames).toHaveBeenCalled();
  }
});

it('with no stage (an avatar world, not a stage) the command is a no-op, never a throw', () => {
  const s = { wakeFrames: vi.fn(), stageHost: null };
  expect(() => AvatarRenderer.prototype.handleCommand.call(s as unknown as AvatarRenderer, { v: 1, cmd: 'maneuver', clip: 'fly_roll' })).not.toThrow();
});
