/** The three places that show live connections agree (the owner, 2026-11-14: "it shows on the top
 *  right three are live and even on the top left of the companion studio in the header it shows three live"): the
 *  studio header, the OBS tab's count and the OBS tab's list read one state, so the header's number, the tab's number
 *  and the green dots are always the same number. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

type Socket = { id: string; source: string; since: number };
const h = vi.hoisted(() => ({ states: [] as unknown[], cursor: 0, renderers: [] as Socket[], listening: false }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: () => undefined,
  useState: (init: unknown) => {
    const index = h.cursor++;
    if (!(index in h.states)) h.states[index] = typeof init === 'function' ? (init as () => unknown)() : init;
    return [h.states[index], (value: unknown) => { h.states[index] = value; }];
  },
}));
vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p, isTauri: () => false }));
vi.mock('../../store/profile.ts', () => ({ useProfile: (pick: (s: unknown) => unknown) => pick({ profile: 'streamer' }) }));
vi.mock('../../store/species.ts', () => ({ useSpecies: { getState: () => ({ load: () => undefined }) } }));
vi.mock('./useCompanionStudio.ts', async () => {
  const { liveConnections } = await import('./liveConnections.ts');
  return {
    useCompanionStudio: () => ({
      app: { done: true, error: null }, companions: undefined, preview: '/overlay', species: [], chosen: null, speciesError: null, choose: () => undefined,
      detail: null, persona: undefined, link: null, stage: { width: 1920, height: 1080 }, live: h.renderers, dropLive: () => undefined, retryApp: () => undefined,
      connections: liveConnections(h.renderers, h.listening),
      stages: [], world: null, setWorld: () => undefined, size: null, screen: null, setSize: () => undefined,
    }),
  };
});
vi.mock('./usePreviewBridge.ts', async () => {
  const { NOTHING } = await import('../../lib/previewBridge.ts');
  return { usePreviewBridge: () => ({ can: NOTHING, hour: () => undefined, ready: false, loads: {}, state: null, reaction: null }) };
});
vi.mock('./useStudioControl.ts', () => ({
  useStudioControl: (bridge: Record<string, unknown>) => ({ control: bridge, live: false, relay: () => undefined }),
}));
vi.mock('./useStageBudget.ts', () => ({ useStageBudget: () => ({ stages: [], done: false, failed: null, retry: null }), useRetryTally: () => ({ tally: undefined, retried: () => undefined }) }));
vi.mock('./loadPipeline.ts', () => ({ loadPipeline: () => ({}) }));
vi.mock('./useLoadTiming.ts', () => ({ useLoadTiming: () => null }));
vi.mock('./useStudioLayout.ts', () => ({
  useStudioLayout: () => ({ root: { current: null }, expanded: false, setExpanded: () => undefined, stack: false, handle: {}, tabsWidth: 360 }),
}));
import { CompanionStudio } from './CompanionStudio.tsx';
import { StudioTabs } from './StudioTabs.tsx';
import { ObsTab } from './tabs/ObsTab.tsx';
import { LISTEN_OFF_NOTE, OWN_PREVIEW_NOTE } from './liveConnections.ts';

const GREEN = 'bg-ok';
const LIVE_COUNT = /^(\d+) live\b/;

/** A tree's own elements, without opening its child components. */
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
/** The words an element shows itself (its string and number children, joined). */
const words = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('');
const isDot = (n: ReactElement<any>): boolean => typeof n.props?.className === 'string' && n.props.className.includes('w-1.5 h-1.5 rounded-full');
const countIn = (nodes: ReactElement<any>[]): number[] => nodes.map((n) => LIVE_COUNT.exec(words(n))).filter((m) => m !== null).map((m) => Number(m![1]));

/** What each of the three places shows for the sockets and the persona's state in `h`. */
function shown() {
  h.cursor = 0;
  const page = elements(CompanionStudio());
  const header = elements(page.find((n) => n.type === 'header'));
  const headerCounts = countIn(header);
  const headerDot = header.find(isDot)!;
  // The OBS tab as the page's own tabs render it: the same props, opened one level at a time.
  const tabs = page.find((n) => n.type === StudioTabs)!;
  const obs = elements(StudioTabs({ ...tabs.props, tab: 'obs' })).find((n) => n.type === ObsTab)!;
  const tab = elements(ObsTab(obs.props));
  // The connections are the tab's one unordered list (the OBS steps are an ordered one); none when nothing is connected.
  const rows = elements(tab.find((n) => n.type === 'ul')).filter((n) => n.type === 'li').map((li) => {
    const inside = elements(li);
    return { text: inside.map(words).join(' '), green: inside.find(isDot)!.props.className.includes(GREEN) };
  });
  return {
    header: headerCounts,
    headerText: header.map(words).join(' '),
    headerGreen: headerDot.props.className.includes(GREEN),
    topRight: countIn(tab),
    rows,
    tabText: tab.map(words).join(' '),
  };
}
const socket = (id: string, source: string): Socket => ({ id, source, since: 0 });
const OBS_PREVIEW_LISTEN = [socket('o', 'overlay'), socket('p', 'preview'), socket('l', 'listen')];

beforeEach(() => { h.states = []; h.cursor = 0; h.renderers = []; h.listening = false; });

it.each([
  { name: 'the owner’s case: OBS, the preview and the voice player open, the persona off', sockets: OBS_PREVIEW_LISTEN, listening: false, live: 1 },
  { name: 'the same with the persona listening', sockets: OBS_PREVIEW_LISTEN, listening: true, live: 2 },
  { name: 'only the studio and the voice player, the persona off', sockets: [socket('p', 'preview'), socket('l', 'listen')], listening: false, live: 0 },
  { name: 'only the studio and the voice player, the persona listening', sockets: [socket('p', 'preview'), socket('l', 'listen')], listening: true, live: 1 },
  { name: 'two OBS sources and the desktop', sockets: [socket('o1', 'overlay'), socket('o2', 'overlay'), socket('d', 'presenter')], listening: false, live: 3 },
  { name: 'nothing connected', sockets: [], listening: true, live: 0 },
])('the header, the top-right count and the list agree: $name', ({ sockets, listening, live }) => {
  h.renderers = sockets;
  h.listening = listening;
  const s = shown();
  // Each place shows exactly one count.
  expect(s.header).toHaveLength(1);
  expect(s.topRight).toHaveLength(1);
  const greenRows = s.rows.filter((row) => row.green).length;
  expect(s.header[0]).toBe(live);
  expect(s.topRight[0]).toBe(s.header[0]);
  expect(greenRows).toBe(s.header[0]);
  expect(s.headerGreen).toBe(live > 0);
  // Every socket still has its row (a stale one can be closed), live or not.
  expect(s.rows).toHaveLength(sockets.length);
});

it('listen is off with the persona off: a grey row that says why, and the header does not name it', () => {
  h.renderers = OBS_PREVIEW_LISTEN;
  const s = shown();
  const listen = s.rows.find((row) => row.text.includes('Listen'))!;
  expect(listen.green).toBe(false);
  expect(listen.text).toContain(LISTEN_OFF_NOTE);
  expect(s.headerText).toContain('1 live · OBS');
  expect(s.headerText).not.toContain('listen');
});

it('listen lights when the persona is listening, in all three places', () => {
  h.renderers = OBS_PREVIEW_LISTEN;
  h.listening = true;
  const s = shown();
  const listen = s.rows.find((row) => row.text.includes('Listen'))!;
  expect(listen.green).toBe(true);
  expect(listen.text).not.toContain(LISTEN_OFF_NOTE);
  expect(s.headerText).toContain('2 live · OBS, listen');
});

it('the preview is named as the studio’s own and is not a live connection anywhere', () => {
  h.renderers = OBS_PREVIEW_LISTEN;
  const s = shown();
  const preview = s.rows.find((row) => row.text.includes('Studio preview'))!;
  expect(preview.green).toBe(false);
  expect(preview.text).toContain(OWN_PREVIEW_NOTE);
  expect(s.headerText).not.toContain('preview');
  // The old footnote counted it ("The preview here counts as one."): gone.
  expect(s.tabText).not.toContain('counts as one');
});

it('with nothing connected the list says so', () => {
  const s = shown();
  expect(s.rows).toHaveLength(0);
  expect(s.tabText).toContain('None connected.');
});
