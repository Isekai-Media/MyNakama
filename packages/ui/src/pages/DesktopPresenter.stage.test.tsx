import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The desktop presenter's own stage: the presenter window holds no panel proof, so a
 * daemon post is 403 on a packaged build. The companion's scene and the walk-in go to its own renderer (`stage.apply`).
 */
const h = vi.hoisted(() => ({
  effects: [] as Array<() => unknown>, states: 0,
  apply: vi.fn(), fire: vi.fn(), post: vi.fn(), walkIn: vi.fn(),
  getSpecies: vi.fn(), prefs: [] as Array<(cmd: unknown) => void>,
}));
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(),
  // personaId, scene, owed, shown, personaRead, placed
  useState: () => { const i = h.states++; return [['fixture', { world: '', atmosphere: '', props: ['pet'] }, Promise.resolve(true), false, true, true][i], vi.fn()]; },
  useRef: (v: unknown) => ({ current: v ?? null }), useMemo: () => ({}), useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: '/presenter/desktop', search: '' }), Navigate: () => null }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (path: string) => path }));
vi.mock('../avatar/useAvatarStage.ts', () => ({ useAvatarStage: () => ({ status: 'Connected', connected: true, fire: h.fire, apply: h.apply,
  onCompanionPrefs: (cb: (cmd: unknown) => void) => { h.prefs.push(cb); return () => { h.prefs = h.prefs.filter((x) => x !== cb); }; } }) }));
vi.mock('../presenter/stageHooks.ts', () => ({ stageHooksOf: () => ({ hitTest: () => true, setDormant: vi.fn() }) }));
vi.mock('../presenter/walkIn.ts', () => ({ walkIn: h.walkIn }));
vi.mock('./overlayFrameCap.ts', () => ({ useOverlayFrameCap: () => undefined }));
vi.mock('../api/species.ts', () => ({ getSpecies: () => h.getSpecies() }));
vi.mock('../api/personas.ts', () => ({ listPersonas: vi.fn(async () => []), getPersona: vi.fn() }));
vi.mock('../api/onboarding.ts', () => ({ getOnboarding: vi.fn(async () => ({ arrival: null })) }));
vi.mock('../api/avatar.ts', async (original) => ({ ...await original<typeof import('../api/avatar.ts')>(),
  postAvatarCommand: h.post,
  getAvatarProps: async () => ({ props: [{ id: 'pet', rel: 'props/pet/prop.glb', anchors: [], meta: {} }] }),
}));
import { DesktopPresenter, followChosenCompanion } from './DesktopPresenter.tsx';

// The page's effects, in order: transparency, the persona read, the scene, the not-owed show, the walk-in.
const SCENE_EFFECT = 2;
const WALK_IN_EFFECT = 4;

beforeEach(() => {
  vi.stubGlobal('window', { innerWidth: 1920, innerHeight: 1080, location: { search: '' } });
  h.effects = []; h.states = 0;
  h.apply.mockReset().mockResolvedValue(undefined);
  h.fire.mockReset().mockResolvedValue(undefined);
  h.post.mockReset().mockRejectedValue(new Error('avatar command 403'));
  h.walkIn.mockReset().mockResolvedValue('played');
  h.getSpecies.mockReset().mockRejectedValue(new Error('offline'));
  h.prefs = [];
});

it('places the companion on its own stage with no daemon post, so a proof-on daemon cannot refuse it', async () => {
  DesktopPresenter();
  h.effects[SCENE_EFFECT]!();
  await vi.waitFor(() => expect(h.apply).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'scene', props: [expect.objectContaining({ id: 'pet' })] })));
  expect(h.post).not.toHaveBeenCalled();
  expect(h.fire).not.toHaveBeenCalled();
});

it('the walk-in moves the companion on its own stage, never through the daemon', () => {
  DesktopPresenter();
  h.effects[WALK_IN_EFFECT]!();
  expect(h.walkIn).toHaveBeenCalledTimes(1);
  expect(h.walkIn.mock.calls[0]![0].fire).toBe(h.apply);
});

/** A pick in the companion picker reaches the desktop window: picking the dragon and pressing Load once left the
 *  window on the fox, because it placed its scene once, with the companion the daemon named then, and nothing placed it
 *  again on a choice. */
const companion = (id: string, family: string) => ({ id, propId: '', name: id, family, birth: null, thumbRel: null, description: null, manifest: 2, manifestRel: `companions/${family}/${id}/companion.json` });
const fox = companion('fox', 'ground-quadruped');
const dragon = companion('dragon', 'winged-quadruped');
const scenesWith = (id: string) => h.apply.mock.calls.filter(([c]) => c?.cmd === 'scene' && Array.isArray(c.props) && c.props.some((p: { creatureUrl?: string }) => p.creatureUrl?.includes(encodeURIComponent(`/${id}/companion.json`))));

it('a choice made elsewhere (the studio\'s Load) places the scene again with the companion now in use', async () => {
  vi.stubGlobal('document', { hidden: false, documentElement: { style: { background: '' } }, body: { style: { background: '' } } });
  let chosen = 'fox';
  h.getSpecies.mockReset().mockImplementation(async () => ({ species: [fox, dragon], chosen, missing: [] }));
  DesktopPresenter();
  h.effects.forEach((fn) => fn());
  await vi.waitFor(() => expect(scenesWith('fox')).toHaveLength(1));
  chosen = 'dragon';
  h.prefs.forEach((cb) => cb({ cmd: 'companionPrefs' }));
  await vi.waitFor(() => expect(scenesWith('dragon')).toHaveLength(1));
  // The pet stays: the whole scene is placed again, only its companion changed.
  const last = h.apply.mock.calls.at(-1)![0];
  expect(last.props.map((p: { id: string }) => p.id)).toEqual(['dragon', 'pet']);
  vi.unstubAllGlobals();
});

describe('followChosenCompanion', () => {
  const run = (answers: Array<string | null>, placed = true) => {
    let heard: () => void = () => undefined;
    const place = vi.fn();
    const off = vi.fn();
    const stop = followChosenCompanion({ prefs: (fn) => { heard = fn; return off; }, chosen: async () => answers.shift() ?? null, placedScene: () => placed, place });
    return { hear: () => heard(), place, stop, off };
  };

  it('the first answer is the companion already placed; the same companion again places nothing', async () => {
    const f = run(['fox', 'fox']);
    f.hear();
    await new Promise((r) => setTimeout(r, 0));
    expect(f.place).not.toHaveBeenCalled();
  });

  it('a new companion places the scene once; before the scene is placed, the first placing reads it itself', async () => {
    const f = run(['fox', 'dragon']);
    await new Promise((r) => setTimeout(r, 0));
    f.hear();
    await vi.waitFor(() => expect(f.place).toHaveBeenCalledTimes(1));
    const early = run(['fox', 'dragon'], false);
    await new Promise((r) => setTimeout(r, 0));
    early.hear();
    await new Promise((r) => setTimeout(r, 0));
    expect(early.place).not.toHaveBeenCalled();
  });

  it('stopped, it hears nothing more and places nothing', async () => {
    const f = run(['fox', 'dragon']);
    f.stop();
    expect(f.off).toHaveBeenCalledTimes(1);
    f.hear();
    await new Promise((r) => setTimeout(r, 0));
    expect(f.place).not.toHaveBeenCalled();
  });
});
