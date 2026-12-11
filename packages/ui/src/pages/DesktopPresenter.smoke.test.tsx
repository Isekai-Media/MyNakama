import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

/**
 * The picker smoke test: for EVERY installed companion, the Companion
 * Studio's picker previews it, Load chooses it, and the desktop window's stage then holds THAT companion; then it
 * switches back. The companions are the daemon's own catalog over the repo's tracked library
 * (`library/companions/index.json`), the list the app's picker reads, never a literal list here.
 *
 * Both pages run as written, through a small hook runner (state, refs, effects re-run when their deps change). Mocked
 * are only the edges: the daemon's species routes (a choice publishes the companion prefs to every renderer, as the
 * daemon's bus does), the persona read, the shell and the renderer (its `apply` is what the stage was told to hold).
 */
const h = vi.hoisted(() => {
  type Slot = { vals: unknown[]; dirty: boolean; pending: Array<() => void> };
  const slots: Record<string, Slot> = {};
  let cur: Slot = { vals: [], dirty: false, pending: [] };
  let at = 0;
  const changed = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) =>
    !a || !b || a.length !== b.length || a.some((d, k) => !Object.is(d, b[k]));
  const hooks = {
    useState: (init: unknown) => {
      const i = at++;
      const s = cur;
      if (!(i in s.vals)) s.vals[i] = typeof init === 'function' ? (init as () => unknown)() : init;
      return [s.vals[i], (v: unknown) => {
        const next = typeof v === 'function' ? (v as (p: unknown) => unknown)(s.vals[i]) : v;
        if (!Object.is(next, s.vals[i])) { s.vals[i] = next; s.dirty = true; }
      }];
    },
    useRef: (init: unknown) => {
      const i = at++;
      if (!(i in cur.vals)) cur.vals[i] = { current: init };
      return cur.vals[i];
    },
    useMemo: (fn: () => unknown, deps?: unknown[]) => {
      const i = at++;
      const prev = cur.vals[i] as { deps?: unknown[]; value: unknown } | undefined;
      if (!prev || changed(deps, prev.deps)) cur.vals[i] = { deps, value: fn() };
      return (cur.vals[i] as { value: unknown }).value;
    },
    useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => unknown, deps?: unknown[]) => {
      const i = at++;
      const s = cur;
      const prev = s.vals[i] as { deps?: unknown[]; cleanup?: () => void } | undefined;
      if (prev && !changed(deps, prev.deps)) return;
      s.vals[i] = { deps, cleanup: prev?.cleanup };
      s.pending.push(() => {
        prev?.cleanup?.();
        const out = fn();
        s.vals[i] = { deps, cleanup: typeof out === 'function' ? (out as () => void) : undefined };
      });
    },
  };
  /** Renders one component in its own hook slot and runs the effects that render owes. */
  function render<T>(slot: string, fn: () => T): T {
    cur = slots[slot] ??= { vals: [], dirty: false, pending: [] };
    at = 0;
    cur.dirty = false;
    const s = cur;
    const out = fn();
    const owed = s.pending.splice(0);
    owed.forEach((run) => run());
    return out;
  }
  function unmount(slot: string) {
    for (const v of slots[slot]?.vals ?? []) (v as { cleanup?: () => void } | null)?.cleanup?.();
    delete slots[slot];
  }
  return {
    hooks, render, unmount, dirty: (slot: string) => slots[slot]?.dirty ?? false,
    apply: vi.fn(async (_cmd: Record<string, unknown>) => undefined),
    prefs: new Set<(cmd: unknown) => void>(),
    chosen: null as string | null,
    species: [] as Array<{ id: string; manifestRel?: string }>,
  };
});
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...h.hooks }));
vi.mock('react-router-dom', () => ({ useLocation: () => ({ pathname: '/presenter/desktop', search: '' }), Navigate: () => null }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock('../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (path: string) => path }));
// The renderer: one stable stage (as the hook's memo keeps it), whose `apply` is what the stage was told to hold, and
// whose companion prefs feed is the daemon's publish.
const stage = {
  status: 'Ready', connected: true, apply: h.apply, fire: h.apply, poke: vi.fn(), talkAnchor: () => null,
  frameRate: () => null, setRenderPaused: vi.fn(),
  onCompanionPrefs: (cb: (cmd: unknown) => void) => { h.prefs.add(cb); return () => { h.prefs.delete(cb); }; },
};
vi.mock('../avatar/useAvatarStage.ts', () => ({ useAvatarStage: () => stage }));
vi.mock('../presenter/stageHooks.ts', () => ({ stageHooksOf: () => ({ hitTest: () => false, setDormant: vi.fn() }) }));
vi.mock('../presenter/walkIn.ts', () => ({ walkIn: vi.fn(async () => 'played') }));
vi.mock('./overlayFrameCap.ts', () => ({ useOverlayFrameCap: () => undefined }));
vi.mock('../api/personas.ts', () => ({
  listPersonas: vi.fn(async () => [{ id: 'fixture', avatar: { enabled: true } }]),
  getPersona: vi.fn(async () => ({ id: 'fixture', avatar: { enabled: true, scene: { world: '', atmosphere: '', props: [] } } })),
}));
vi.mock('../api/onboarding.ts', () => ({ getOnboarding: vi.fn(async () => ({ arrival: null })) }));
vi.mock('../api/avatar.ts', async (original) => ({ ...await original<typeof import('../api/avatar.ts')>(),
  getAvatarProps: async () => ({ props: [] }),
}));
// The daemon's species routes: GET answers the catalog and the choice; PUT saves the choice and publishes the
// companion prefs to every renderer (the daemon's `companion.prefs` bus event, companionPrefsFeed.ts).
vi.mock('../api/species.ts', () => {
  const snapshot = () => ({ species: h.species, chosen: h.chosen, missing: [] });
  return {
    getSpecies: vi.fn(async () => snapshot()),
    chooseSpecies: vi.fn(async (id: string) => {
      if (!h.species.some((s) => s.id === id)) throw new Error(`unknown companion ${id}`);
      h.chosen = id;
      queueMicrotask(() => h.prefs.forEach((cb) => cb({ cmd: 'companionPrefs' })));
      return snapshot();
    }),
  };
});

import { listCompanions } from '../../../daemon/src/avatar/species/companions.ts';
import { libraryPackageFiles } from '../../../daemon/src/avatar/species/packageFiles.ts';
import { resolveChosen } from '../../../daemon/src/avatar/species/companions.ts';
import { chooseSpecies } from '../api/species.ts';
import type { SpeciesInfo } from '../api/species.ts';
import { avatarAssetUrl } from '../api/avatar.ts';
import { useSpecies } from '../store/species.ts';
import { STUDIO_COPY } from '../lib/companionStudio.ts';
import { DesktopPresenter } from './DesktopPresenter.tsx';
import { CompanionPicker } from './companions/CompanionPicker.tsx';

/** The repo's tracked companion library, the one the daemon reads in development. */
const LIBRARY = fileURLToPath(new URL('../../../../library', import.meta.url));

const settle = async (slot: string, draw: () => unknown) => {
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 0));
    if (h.dirty(slot)) h.render(slot, draw);
  }
};

/** Every element in a tree, with each function component drawn in place (the picker's own view). */
function elements(node: unknown): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  const el = node as ReactElement<any>;
  if (typeof el.type === 'function') return elements((el.type as (p: unknown) => unknown)(el.props));
  return [el, ...elements(el.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');

/** The companion the desktop window's stage was last told to hold: the creature link on its last scene of props. */
function onStage(): string | null {
  const scenes = h.apply.mock.calls.map((c) => c[0]).filter((c) => c.cmd === 'scene' && Array.isArray(c.props));
  const last = scenes.at(-1) as { props: Array<{ creatureUrl?: string }> } | undefined;
  const links = (last?.props ?? []).map((p) => p.creatureUrl).filter((u): u is string => typeof u === 'string');
  return links.length === 1 ? links[0]! : null;
}

let companions: SpeciesInfo[] = [];
/** Two full page renders per installed companion: measured at 0.7-0.8 s alone and 3.8 s with every core held busy,
 *  so the default 5 s is too tight on a slower shared machine; 30 s leaves about eight times the loaded run. */
const EVERY_COMPANION_TIMEOUT_MS = 30_000;
const presenter = () => h.render('presenter', () => DesktopPresenter());
const studioPicker = () => h.render('picker', () => elements(CompanionPicker({
  species: companions,
  chosen: useSpecies.getState().snapshot?.chosen ?? h.chosen,
  // The studio's own wiring (CompanionStudio.tsx): the species store's choose, the path Settings › Companion takes.
  onChoose: (id) => void useSpecies.getState().choose(id),
})));

beforeEach(async () => {
  vi.stubGlobal('window', { innerWidth: 1920, innerHeight: 1080, location: { search: '' }, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('document', { hidden: false, documentElement: { style: { background: '' } }, body: { style: { background: '' } } });
  companions = (await listCompanions(libraryPackageFiles(() => LIBRARY))).installed.map((c) => c.info) as SpeciesInfo[];
  h.species = companions;
  // The companion in use at start: the daemon's own default for a fresh install (no saved pick).
  h.chosen = resolveChosen(null, companions)?.id ?? null;
  useSpecies.setState({ snapshot: { species: companions, chosen: h.chosen, missing: [] } as never, error: null });
  h.apply.mockClear();
  h.prefs.clear();
});
afterEach(() => {
  h.unmount('presenter');
  h.unmount('picker');
  vi.unstubAllGlobals();
});

it('every installed companion: picked in the studio, Load, and the desktop window holds it; then back', async () => {
  // Loud: a catalog of one cannot prove a switch.
  expect(companions.length, `the smoke test needs at least two installed companions in ${LIBRARY}`).toBeGreaterThanOrEqual(2);
  const start = h.chosen!;
  const link = (id: string) => avatarAssetUrl(companions.find((c) => c.id === id)!.manifestRel!);
  const name = (url: string | null) => companions.find((c) => url === link(c.id))?.id ?? url;

  presenter();
  await settle('presenter', () => DesktopPresenter());
  expect(name(onStage()), 'the desktop window opens on the companion in use').toBe(start);

  /** Picks `id` in the studio's dropdown, presses Load, and lets every page catch up. */
  const pickAndLoad = async (id: string) => {
    let nodes = studioPicker();
    nodes.find((n) => n.type === 'select')!.props.onChange({ target: { value: id } });
    await settle('picker', studioPicker);
    nodes = studioPicker();
    const load = nodes.find((n) => n.type === 'button' && text(n) === STUDIO_COPY.load);
    expect.soft(load, 'the picker has a Load button under the companions').toBeDefined();
    if (load && !load.props.disabled) load.props.onClick();
    await settle('picker', studioPicker);
    await settle('presenter', () => DesktopPresenter());
  };

  for (const c of companions) {
    await pickAndLoad(c.id);
    expect(h.chosen, `Load chose ${c.id}`).toBe(c.id);
    expect(name(onStage()), `after Load of ${c.id}, the desktop window holds ${c.id}`).toBe(c.id);
    await pickAndLoad(start);
    expect(name(onStage()), `switched back from ${c.id}, the desktop window holds ${start} again`).toBe(start);
  }
  expect(vi.mocked(chooseSpecies).mock.calls.length).toBeGreaterThan(0);
}, EVERY_COMPANION_TIMEOUT_MS);
