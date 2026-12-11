import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ profile: 'streamer' as any, snapshot: null as any, setup: null as any, open: vi.fn(), patch: vi.fn(), navigate: vi.fn(), search: '', stages: null as null | unknown[], obs: null as null | { state: string } }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useState: (v: any) => [Array.isArray(v) && h.stages ? h.stages : v, () => undefined], useEffect: () => undefined }));
vi.mock('../../api/personas.ts', () => ({ listPersonas: vi.fn() }));
vi.mock('../../api/avatar.ts', () => ({ getAvatarWorlds: vi.fn() }));
vi.mock('../../store/profile.ts', async () => {
  const { profileSnapshot } = await import('../../shell/moduleSnapshot.fixture.ts');
  return { useProfile: (pick: (s: any) => unknown) => pick({ profile: h.profile, snapshot: profileSnapshot(h.profile) }) };
});
vi.mock('../../store/settings.ts', () => ({ useSettings: (pick: (s: any) => unknown) => pick({ snapshot: h.snapshot }) }));
vi.mock('../../store/streamerSetup.ts', () => ({ useStreamerSetup: (pick: (s: any) => unknown) => pick({ view: h.setup, open: h.open, patch: h.patch }) }));
vi.mock('../../onboarding/streamer/ObsCheck.tsx', () => ({ ObsCheck: function ObsCheck() { return null; } }));
vi.mock('./ChatProof.tsx', () => ({ ChatProof: function ChatProof() { return null; } }));
vi.mock('./StreamerConnections.tsx', () => ({ StreamerConnections: function StreamerConnections() { return null; } }));
vi.mock('react-router-dom', () => ({ useNavigate: () => h.navigate, useSearchParams: () => [new URLSearchParams(h.search)] }));
vi.mock('../../store/obsScene.ts', () => ({ useObsScene: (pick: (s: any) => unknown) => pick({ snapshot: h.obs }) }));
vi.mock('../overview/StreamModeSwitch.tsx', () => ({ StreamModeSwitch: function StreamModeSwitch() { return null; } }));
vi.mock('../../components/FrameCapControl.tsx', () => ({ FrameCapControl: function FrameCapControl() { return null; } }));
import { StreamerTab, wantedStreamerTopic } from './StreamerTab.tsx';
import { STREAMER_TAB_PATH, streamerTopicPath } from './streamerSetupPlace.ts';
import { StreamerOverlay } from './StreamerOverlay.tsx';
import { TopicList } from './TopicList.tsx';
import { STREAMER_TOPICS } from './streamerTopics.ts';
import { ObsScenes } from './ObsScenes.tsx';
import { StreamerConnections } from './StreamerConnections.tsx';
import { ChatProof } from './ChatProof.tsx';
import { ObsCheck } from '../../onboarding/streamer/ObsCheck.tsx';
import { Btn, Card, ListRow, Select } from '@nakama/kit';
import { OBS_ENVIRONMENT_WORLD } from '@nakama/contracts/settings';
import { FrameCapControl } from '../../components/FrameCapControl.tsx';
import { StreamModeSwitch } from '../overview/StreamModeSwitch.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children), ...(node.type === Card && node.props?.aside ? elements(node.props.aside) : [])];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');

beforeEach(() => { h.snapshot = { settings: { host: '127.0.0.1', port: 3737 } }; h.setup = null; h.open.mockReset(); h.patch.mockReset().mockResolvedValue(undefined); h.stages = null; h.obs = null; h.search = ''; });

it('on the streamer profile: the topics Overlay, OBS and Chat, each opening in place', () => {
  h.profile = 'streamer';
  const list = elements(StreamerTab()).find((n) => n.type === TopicList)!;
  expect(list.props.topics).toBe(STREAMER_TOPICS);
  expect(list.props.open).toEqual([]);
  expect(STREAMER_TOPICS.map((t) => [t.id, t.title])).toEqual([['overlay', 'Overlay'], ['obs', 'OBS'], ['chat', 'Chat']]);
  const partsOf = (id: string) => STREAMER_TOPICS.find((t) => t.id === id)!.parts.map((p) => p.Part);
  expect(partsOf('overlay')).toEqual([StreamerOverlay]);
  expect(partsOf('obs')).toEqual([ObsCheck, ObsScenes]);
  expect(partsOf('chat')).toEqual([ChatProof, StreamerConnections]);
});

it('the Overlay topic: the overlay link, the frame rate and the OBS preview', () => {
  const nodes = elements(StreamerOverlay());
  expect(nodes.some((n) => text(n) === 'http://127.0.0.1:3737/overlay/avatar')).toBe(true);
  expect(nodes.some((n) => n.type === FrameCapControl)).toBe(true);
  nodes.find((n) => n.type === ListRow && n.props.title === 'OBS preview')!.props.onOpen();
  expect(h.navigate).toHaveBeenCalledWith('/companions');
});

it('on desktop it shows only that it belongs to the streamer profile', () => {
  h.profile = 'desktop';
  const nodes = elements(StreamerTab());
  expect(nodes.some((n) => n.type === TopicList)).toBe(false);
  expect(nodes.some((n) => text(n) === 'Available in the streamer profile.')).toBe(true);
});

const setupView = (remaining: string[], overlayWorld: string | null = null) => ({ due: false, done: [], overlayWorld, overlaySize: null, remaining });
const finishButton = () => elements(StreamerTab()).find((n) => n.type === Btn && text(n) === 'Finish setting up');

it('offers "Finish setting up" above the topics while a setup step is left, and it opens the setup', () => {
  h.profile = 'streamer';
  h.setup = setupView(['obs', 'chat']);
  const nodes = elements(StreamerTab());
  expect(nodes.indexOf(nodes.find((n) => n.type === Card && n.props.title === 'A few steps are left')!)).toBeLessThan(nodes.findIndex((n) => n.type === TopicList));
  finishButton()!.props.onClick();
  expect(h.open).toHaveBeenCalled();
  h.setup = setupView([]);
  expect(finishButton()).toBeUndefined();
});

it('the overlay link names the stage saved by the setup', () => {
  h.setup = setupView([], 'obs_stage_stone');
  expect(elements(StreamerOverlay()).some((n) => text(n).endsWith('world=obs_stage_stone'))).toBe(true);
});

describe('the Stage pick offers the OBS world only while OBS is connected (the three world lists agree with the Companion Studio)', () => {
  const STONE = { id: 'obs_stage_stone', name: 'OBS Stage - Stone' };
  const OBS = { id: OBS_ENVIRONMENT_WORLD, name: 'OBS Stage - Face-cam' };
  const stagePick = (saved: string | null, obs: typeof h.obs) => {
    h.profile = 'streamer';
    h.setup = setupView([], saved);
    h.stages = [OBS, STONE];
    h.obs = obs;
    return elements(StreamerOverlay()).find((n) => n.type === Select)!;
  };
  const ids = (pick: ReactElement<any>) => pick.props.choices.map((c: { id: string }) => c.id);

  it('with OBS off (unknown, or not answered yet) the OBS world is not listed', () => {
    for (const obs of [{ state: 'unknown' }, null]) expect(ids(stagePick(STONE.id, obs))).toEqual([STONE.id]);
  });

  it('with OBS connected it is listed, and a saved OBS world is the pick', () => {
    const pick = stagePick(OBS_ENVIRONMENT_WORLD, { state: 'connected' });
    expect(ids(pick)).toEqual([OBS.id, STONE.id]);
    expect(pick.props.value).toBe(OBS_ENVIRONMENT_WORLD);
  });

  it('a saved OBS world while OBS is off: Stone is in force, as in the Studio, never an empty pick, and the saved world is not overwritten', () => {
    const pick = stagePick(OBS_ENVIRONMENT_WORLD, { state: 'unknown' });
    expect(pick.props.value).toBe(STONE.id);
    expect(ids(pick)).toContain(pick.props.value);
    expect(h.patch).not.toHaveBeenCalled();
  });

  // The owner's ruling: the link is made for OBS, so it names the SAVED world.
  it('the copyable overlay link names the saved world, the OBS world, while OBS is off and the Select shows Stone', () => {
    const pick = stagePick(OBS_ENVIRONMENT_WORLD, { state: 'unknown' });
    expect(pick.props.value).toBe(STONE.id);
    const link = elements(StreamerOverlay()).map(text).filter((t) => t.startsWith('http://'));
    expect(link).toEqual([`http://127.0.0.1:3737/overlay/avatar?world=${OBS_ENVIRONMENT_WORLD}`]);
  });
});

it('?topic=overlay opens the Overlay topic (the Overlays area\'s "Its look is in Settings"); a missing or unknown topic opens as before (overlays C, rider 2)', () => {
  h.profile = 'streamer';
  const openOf = (search: string) => { h.search = search; return elements(StreamerTab()).find((n) => n.type === TopicList)!.props.open; };
  expect(openOf('topic=overlay')).toEqual(['overlay']);
  expect(openOf('topic=chat')).toEqual(['chat']);
  expect(openOf('')).toEqual([]);
  expect(openOf('topic=nonsense')).toEqual([]);
  expect(openOf('topic=')).toEqual([]);
  expect(wantedStreamerTopic(new URLSearchParams('topic=%3Cscript%3E'))).toBeNull();
  expect(streamerTopicPath('overlay')).toBe(`${STREAMER_TAB_PATH}?topic=overlay`);
});

it('Stream mode sits at the very top of the Streamer tab, the Overview switch itself: one setting, never doubled', () => {
  h.profile = 'streamer';
  const page = StreamerTab() as ReactElement<any>;
  const nodes = elements(page.props.children);
  expect(nodes[0]!.type).toBe(StreamModeSwitch);
  expect(nodes.filter((n) => n.type === StreamModeSwitch)).toHaveLength(1);
});
