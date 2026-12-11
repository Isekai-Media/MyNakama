// The energy-modes wire: `companionPrefs` carries the size and, from a new daemon, the energy and the range; the renderer
// hands both to the stage's director. An old daemon sends neither: calm and everywhere (today). Run with a stand-in renderer.
import { it, expect, vi } from 'vitest';
import { AvatarRenderer } from './renderer.ts';
import type { AvatarCommand } from '../../api/avatar.ts';
import type { CmdCompanionPrefs, CompanionEnergy as WireEnergy, CompanionRange as WireRange } from '@nakama/contracts/avatar';
import type { CompanionEnergy, CompanionRange } from '../director/directorSpec.ts';

function stand() {
  return { wakeFrames: vi.fn(), setCompanionSize: vi.fn(), stageHost: { setEnergy: vi.fn(), setBehaviourPreferences: vi.fn() } };
}

it('companionPrefs hands the energy and the range to the stage, with the size as before', () => {
  const s = stand();
  AvatarRenderer.prototype.handleCommand.call(s as unknown as AvatarRenderer, { v: 1, cmd: 'companionPrefs', size: 1.25, energy: 'hyper', range: 'air' });
  expect(s.setCompanionSize).toHaveBeenCalledWith(1.25);
  expect(s.stageHost.setEnergy).toHaveBeenCalledWith('hyper', 'air');
});

it('an old daemon (size only) means calm and everywhere', () => {
  const s = stand();
  AvatarRenderer.prototype.handleCommand.call(s as unknown as AvatarRenderer, { v: 1, cmd: 'companionPrefs', size: 1 });
  expect(s.stageHost.setEnergy).toHaveBeenCalledWith('calm', 'everywhere');
  expect(s.stageHost.setBehaviourPreferences).toHaveBeenCalledWith({ events: {}, idle: {} });
});

it('the engine’s names are the wire’s, both ways (the daemon’s line is the app’s command)', () => {
  const e: CompanionEnergy[] = ['idle', 'calm', 'lively', 'hyper'] satisfies WireEnergy[];
  const r: CompanionRange[] = ['everywhere', 'ground', 'air'] satisfies WireRange[];
  const back: WireEnergy[] = e, rb: WireRange[] = r;
  const line: CmdCompanionPrefs = { v: 1, cmd: 'companionPrefs', size: 1, energy: 'idle', range: 'ground' };
  const asApp: AvatarCommand = line;
  expect([back.length, rb.length, asApp.cmd]).toEqual([4, 3, 'companionPrefs']);
});
