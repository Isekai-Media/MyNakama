import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { useAvatarStage } from '../useAvatarStage.ts';
import { AvatarRenderer } from '../renderer/renderer.ts';
import { DEFAULT_COMPANION_EVENTS } from '../../lib/companionBehaviour.ts';

afterEach(() => vi.unstubAllGlobals());
describe('stream event wire', () => {
  it('passes event and Idle overrides on the same command as energy', () => {
    const stageHost = { setEnergy: vi.fn(), setBehaviourPreferences: vi.fn() };
    const renderer = { wakeFrames: vi.fn(), setCompanionSize: vi.fn(), stageHost };
    const events = { ...DEFAULT_COMPANION_EVENTS, follow: { enabled: false, cooldownSeconds: 0 } }, idle = { lapSeconds: 45, restSeconds: 240 };
    AvatarRenderer.prototype.handleCommand.call(renderer as unknown as AvatarRenderer, { cmd: 'companionPrefs', size: 1, energy: 'idle', events, idle });
    expect(stageHost.setEnergy).toHaveBeenCalledWith('idle', 'everywhere');
    expect(stageHost.setBehaviourPreferences).toHaveBeenCalledWith({ events, idle });
  });
  it('routes intents through the staged queue and keeps unstaged companions on their existing path', () => {
    const staged = { interrupt: vi.fn() }, other = { interrupt: vi.fn() };
    const stageHost = { companion: { actor: staged }, interrupt: vi.fn() };
    const renderer = { wakeFrames: vi.fn(), stageHost, placedProps: new Map([['first', { companion: staged }], ['other', { companion: other }]]) };
    AvatarRenderer.prototype.handleCommand.call(renderer as unknown as AvatarRenderer, { cmd: 'intent', id: 'test', kind: 'mention' });
    expect(stageHost.interrupt).toHaveBeenCalledWith('mention');
    expect(staged.interrupt).not.toHaveBeenCalled();
    expect(other.interrupt).toHaveBeenCalledWith('mention');
  });
  it.each([
    ['overlay', '?preview=1', true], ['overlay', '', false], ['studio', '?preview=1', false],
  ] as const)('only exposes onReaction to the preview (%s %s)', (source, search, expected) => {
    vi.stubGlobal('window', { location: { search } });
    let exposed = false;
    function Probe() {
      const stage = useAvatarStage({ source, canvasRef: { current: null }, personaId: undefined, framing: 'full', helpers: false });
      exposed = typeof stage.onReaction === 'function';
      return null;
    }
    renderToString(createElement(Probe));
    expect(exposed).toBe(expected);
  });
});
