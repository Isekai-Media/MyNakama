import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  status: 'Connected', connected: true,
  states: 0, effects: [] as Array<() => unknown>, fire: vi.fn(), apply: vi.fn(), post: vi.fn(),
  facing: undefined as number | undefined,
  set: vi.fn(), setWorld: vi.fn(), liveWorld: null as string | null, liveAt: -1, studio: null as null | ((op: unknown) => void), getSetup: vi.fn(),
}));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: () => { const i = h.states++; return [i === h.liveAt ? h.liveWorld : [undefined, { props: ['pet'], world: '', atmosphere: '' }, true][i], h.set]; },
  useRef: () => ({ current: false }), useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('react-router-dom', () => ({ useSearchParams: () => [new URLSearchParams('persona=fixture')] }));
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => path }));
vi.mock('../avatar/useAvatarStage.ts', () => ({ useAvatarStage: () => ({ status: h.status, connected: h.connected, fire: h.fire, apply: h.apply, setWorld: h.setWorld,
  onStudioOp: (cb: (op: unknown) => void) => { h.studio = cb; return () => { h.studio = null; }; } }) }));
vi.mock('../api/streamerSetup.ts', () => ({ getStreamerSetup: h.getSetup }));
vi.mock('../api/avatar.ts', async original => ({ ...await original<typeof import('../api/avatar.ts')>(),
  postAvatarCommand: h.post,
  getAvatarProps: async () => ({ props: [{ id: 'pet', rel: 'props/pet/prop.glb', anchors: [], meta: { defaultClip: 'hover', facing: h.facing } }] }),
}));
import { AvatarOverlay } from './AvatarOverlay.tsx';
beforeEach(() => { h.states = 0; h.effects = []; h.fire.mockReset().mockResolvedValue(undefined); h.apply.mockReset().mockResolvedValue(undefined); h.post.mockReset().mockRejectedValue(new Error('avatar command 403')); h.status = 'Connected'; h.connected = true; h.facing = undefined; h.set.mockReset(); h.setWorld.mockReset().mockResolvedValue(undefined); h.studio = null; h.liveWorld = null; h.liveAt = -1; h.getSetup.mockReset().mockReturnValue(new Promise(() => undefined)); });
async function sceneEffect() {
  AvatarOverlay();
  h.effects[2]!();
  await vi.waitFor(() => expect(h.apply).toHaveBeenCalled());
}
it('loads saved props once the stage is connected', async () => {
  await sceneEffect();
  expect(h.apply).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'scene', props: [expect.objectContaining({ id: 'pet', defaultClip: 'hover' })] }));
});
it('waits for the socket before sending the standalone scene', () => {
  h.connected = false;
  AvatarOverlay(); h.effects[2]!();
  expect(h.apply).not.toHaveBeenCalled();
});
it.each([[undefined, 0], [90, 90], [0, 0]])('standalone facing honors metadata %s, otherwise faces the camera', async (facing, expected) => {
  h.facing = facing;
  await sceneEffect();
  expect(h.apply).toHaveBeenCalledWith(expect.objectContaining({cmd:'scene',props:[expect.objectContaining({facing:expected})]}));
});
it('the canvas carries the presence fade, so a lost daemon fades the companion out instead of freezing it', async () => {
  const { PRESENCE_CANVAS_CLASS } = await import('./overlayPresence.ts');
  type El = { type: unknown; props: { className?: string; children?: El | El[] } };
  const page = AvatarOverlay() as unknown as { props: { children: El[] } };
  // The canvas sits in the box that is the stage (the idle canvas): the page's children, and theirs.
  const canvas = page.props.children.flatMap((child) => [child, ...[child?.props?.children ?? []].flat()]).find((child) => child?.type === 'canvas');
  expect(canvas?.props.className).toContain(PRESENCE_CANVAS_CLASS);
  // The page's own scene effect keeps its place; the presence effects come after the frame cap's.
  expect(h.effects.length).toBeGreaterThan(2);
});

it('the OBS page takes the studio’s ops: a world swaps the stage live and the environment follows that world', () => {
  AvatarOverlay();
  h.effects[h.effects.length - 1]!();
  expect(h.studio).toBeTypeOf('function');
  h.studio!({ op: 'world', world: 'obs_stage_wood' });
  expect(h.setWorld).toHaveBeenCalledWith('obs_stage_wood');
  expect(h.set).toHaveBeenCalledWith('obs_stage_wood');
});

it('the environment follows the live world: with no link world and none swapped, nothing is read; swapped, it is', () => {
  AvatarOverlay();
  h.effects[h.effects.length - 3]!();
  expect(h.getSetup).not.toHaveBeenCalled();
  // The live world is the page's second-last state (the environment's own setting is the last).
  h.liveAt = h.states - 2;
  h.effects = []; h.states = 0; h.liveWorld = 'facecam';
  AvatarOverlay();
  h.effects[h.effects.length - 3]!();
  expect(h.getSetup).toHaveBeenCalled();
});

// The packaged build's refusal: this page runs outside Nakama's window (OBS, the
// studio's preview iframe) and holds no panel proof, so a daemon post is 403. Its own scene never goes to the daemon.
it('places the companion on its own stage with no daemon post, so a proof-on daemon cannot refuse it', async () => {
  await sceneEffect();
  expect(h.apply).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'scene', props: [expect.objectContaining({ id: 'pet' })] }));
  expect(h.post).not.toHaveBeenCalled();
  expect(h.fire).not.toHaveBeenCalled();
});
it('the fourth wall goes to its own stage too, never through the daemon', () => {
  h.status = 'Ready';
  AvatarOverlay();
  h.effects[4]!();
  expect(h.apply).toHaveBeenCalledWith({ cmd: 'fourthWall', on: true });
  expect(h.fire).not.toHaveBeenCalled();
});
