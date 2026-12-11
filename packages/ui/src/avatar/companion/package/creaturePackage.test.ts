// The creature package: what one creature's folder declares, read once per load (the card, its tolerances, its kind).
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { besideFile, packageFromCard, readPackage as readAny, type CreaturePackage } from './creaturePackage.ts';
import { LoadTimer, type LoadStepMessage } from '../../loadTimer.ts';

const DIR = new URL('../fixtures/legacy-d3/', import.meta.url);
const CARD_URL = '/library/asset?rel=props%2Fd3%2Fcreature.json';
const d3 = (name: string): unknown => JSON.parse(readFileSync(new URL(name, DIR), 'utf8'));
/** The v1 card's tests read the legacy card's text files, kept as a test fixture until the v1 reader is removed (swap part 1). */
const itD3 = it.skipIf(!existsSync(new URL('creature.json', DIR)));

/** Serves the named files (decoded URL's last segment) and records every URL asked; any other name is not ok. */
function serve(files: Record<string, unknown>): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(String(url));
    const name = decodeURIComponent(String(url)).split('/').pop()!;
    return name in files ? { ok: true, json: async () => files[name] } : { ok: false, json: async () => null };
  });
  return asked;
}

function timer() {
  const sent: LoadStepMessage[] = [];
  const lt = new LoadTimer({ source: 'overlay', run: 'r', origin: 0, now: () => performance.now() });
  lt.setSink((m) => { sent.push(m); return true; });
  return { lt, sent };
}

afterEach(() => { vi.unstubAllGlobals(); });

/** The v1 reads: every package here is a v1 card (a v2 one fails the test). */
async function readPackage(...args: Parameters<typeof readAny>): Promise<CreaturePackage | null> {
  const pkg = await readAny(...args);
  if (pkg && pkg.manifest !== 1) throw new Error('read a v2 package from a v1 card');
  return pkg;
}

describe('readPackage', () => {
  itD3('reads D3 as shipped: its identity and kind from prop.json, its card, its tolerances, in one card.fetch step', async () => {
    const asked = serve({ 'creature.json': d3('creature.json'), 'tolerances.json': d3('tolerances.json'), 'prop.json': d3('prop.json') });
    const { lt, sent } = timer();
    const pkg = await readPackage(CARD_URL, () => undefined, lt);
    expect(pkg).not.toBeNull();
    expect({ id: pkg!.id, family: pkg!.family, rig: pkg!.rig, kind: pkg!.kind }).toEqual({ id: 'd3', family: 'winged-quadruped', rig: 'v3', kind: 'dragon' });
    expect(pkg!.card.id).toBe('d3');
    expect(pkg!.variation?.('hover').speed).toEqual([0.85, 1.2]);
    expect(asked).toEqual([CARD_URL, '/library/asset?rel=props%2Fd3%2Ftolerances.json', '/library/asset?rel=props%2Fd3%2Fprop.json']);
    expect(sent.map((m) => [m.step, m.detail])).toEqual([['card.fetch', { cache: 'unknown' }]]);
  });

  itD3("kind is the package's own word: 'companion' without prop.json or without creature.kind, and never its name", async () => {
    const card = d3('creature.json'), prop = d3('prop.json') as { name: string; creature: Record<string, unknown> };
    serve({ 'creature.json': card });
    expect((await readPackage(CARD_URL, () => undefined))!.kind).toBe('companion');
    serve({ 'creature.json': card, 'prop.json': { ...prop, creature: { ...prop.creature, kind: undefined } } });
    const nameless = await readPackage(CARD_URL, () => undefined);
    expect(nameless!.kind).toBe('companion');
    expect(nameless!.kind).not.toBe(prop.name);
    serve({ 'creature.json': card, 'prop.json': 'not a prop' });
    expect((await readPackage(CARD_URL, () => undefined))!.kind).toBe('companion');
  });

  itD3('without prop.json, the identity is the card id and no family or rig', async () => {
    serve({ 'creature.json': d3('creature.json') });
    const pkg = await readPackage(CARD_URL, () => undefined);
    expect({ id: pkg!.id, family: pkg!.family, rig: pkg!.rig, variation: pkg!.variation }).toEqual({ id: 'd3', family: null, rig: null, variation: null });
  });

  it('a card that does not load is no package, and no step is sent', async () => {
    serve({});
    const { lt, sent } = timer();
    expect(await readPackage(CARD_URL, () => undefined, lt)).toBeNull();
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    expect(await readPackage(CARD_URL, () => undefined, lt)).toBeNull();
    expect(sent).toEqual([]);
  });

  it('a card with an unusable behaviour is no package, with the reasons logged once; one with none is no package, silently', async () => {
    serve({ 'creature.json': { id: 'x', behaviour: {} } });
    const lines: string[] = [];
    expect(await readPackage(CARD_URL, (level, msg) => lines.push(`${level} ${msg}`))).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^warn companion behaviour refused: .*the card names no baseLoop$/);
    serve({ 'creature.json': { id: 'x' } });
    expect(await readPackage(CARD_URL, (level, msg) => lines.push(`${level} ${msg}`))).toBeNull();
    expect(lines).toHaveLength(1);
  });

  itD3('file() swaps only the file name, inside an encoded rel= URL', async () => {
    serve({ 'creature.json': d3('creature.json') });
    const pkg = await readPackage(CARD_URL, () => undefined);
    expect(pkg!.file('portrait.png')).toBe('/library/asset?rel=props%2Fd3%2Fportrait.png');
    expect(pkg!.file('face/blink_closed.png')).toBe('/library/asset?rel=props%2Fd3%2Fface/blink_closed.png');
    serve({ 'creature.json': d3('creature.json') });
    const odd = await readPackage('/library/asset?rel=props%2Fcreature.json.d%2Fcreature.json', () => undefined);
    expect(odd!.file('prop.json')).toBe('/library/asset?rel=props%2Fcreature.json.d%2Fprop.json');
  });
});

describe('packageFromCard', () => {
  itD3("an in-memory package: the card's id, kind 'companion', no folder to read files from", () => {
    const pkg = packageFromCard(d3('creature.json'), d3('tolerances.json'), () => undefined);
    expect({ id: pkg!.id, kind: pkg!.kind, family: pkg!.family, rig: pkg!.rig }).toEqual({ id: 'd3', kind: 'companion', family: null, rig: null });
    expect(pkg!.file('portrait.png')).toBeNull();
    expect(pkg!.variation?.('hover').amplitude).toEqual([0.85, 1]);
  });
  itD3('refused tolerances vary nothing, with the reason under the companion id', () => {
    const lines: string[] = [];
    const pkg = packageFromCard(d3('creature.json'), { version: 9 }, (level, msg) => lines.push(`${level} ${msg}`));
    expect(pkg!.variation).toBeNull();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^warn companion 'd3': tolerances refused: /);
  });
});

// The v2 golden: the fox as the authoring pipeline wrote it, pinned as a fixture (fixtures/ground-quadruped/, a byte copy of
// the authoring pipeline's companion.json and family.json) until the imported copy lands in library/companions/ (port S1).
const FOX_DIR = new URL('../fixtures/ground-quadruped/', import.meta.url);
const FOX_URL = '/library/asset?rel=companions%2Fground-quadruped%2Ffox%2Fcompanion.json';
const FAMILY_URL = '/library/asset?rel=companions%2Fground-quadruped%2Ffamily.json';
const fox = (): Record<string, unknown> => JSON.parse(readFileSync(new URL('darkfox/companion.json', FOX_DIR), 'utf8'));
const family = (): Record<string, unknown> => JSON.parse(readFileSync(new URL('family.json', FOX_DIR), 'utf8'));
/** Serves by the decoded rel path, so the family is found only where `../family.json` really points. */
function serveByPath(files: Record<string, unknown>): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(String(url));
    const rel = new URLSearchParams(String(url).split('?')[1] ?? '').get('rel') ?? '';
    return rel in files ? { ok: true, json: async () => files[rel] } : { ok: false, json: async () => null };
  });
  return asked;
}
const foxFiles = (c: unknown = fox(), f: unknown = family()) => ({ 'companions/ground-quadruped/fox/companion.json': c, 'companions/ground-quadruped/family.json': f });

describe('readPackage, manifest v2', () => {
  it('reads the fox: 46 clips, 33 joints, the five reactions, its family beside it, in one card.fetch step', async () => {
    const asked = serveByPath(foxFiles());
    const { lt, sent } = timer();
    const lines: string[] = [];
    const pkg = await readAny(FOX_URL, (level, msg) => lines.push(`${level} ${msg}`), lt);
    expect(lines).toEqual([]);
    if (pkg?.manifest !== 2) throw new Error('the fox did not read as v2');
    expect({ id: pkg.id, family: pkg.family, kind: pkg.kind }).toEqual({ id: 'fox', family: 'ground-quadruped', kind: 'fox' });
    const m = pkg.companion;
    expect(m.clips).toHaveLength(46);
    const kinds: Record<string, number> = {};
    for (const c of m.clips) kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
    expect(kinds).toEqual({ posture: 4, gait: 3, transition: 6, move: 20, event: 5, prop: 4, obstacle: 4 });
    expect(m.skeleton).toEqual({ family: '../family.json', root: 'Root', joints: 33 });
    expect(pkg.skeleton.joints).toHaveLength(33);
    expect(pkg.skeleton.root).toBe('Root');
    expect(m.alerts.reactions).toEqual({ follow: 'event_follow', sub: 'event_sub', raid: 'event_raid', cheer: 'event_cheer', mention: 'event_mention' });
    const byName = new Map(m.clips.map((c) => [c.name, c]));
    for (const clip of Object.values(m.alerts.reactions).flat()) expect(byName.get(clip)?.kind, clip).toBe('event');
    expect(m.base).toBe('stand');
    expect(m.scale.height).toBe(0.5);
    expect(m.locomotion.walk).toEqual({ clip: 'walk', speed: 0.461 });
    expect(m.transitions.blend).toHaveLength(6);
    expect(m.cycle.sleep?.loop).toBe('sleep');
    expect(m.lookAt?.speed).toBe(7); // the companion's own; the family's is 5
    expect(pkg.skeleton.lookAt?.speed).toBe(5);
    expect(m.face?.jaw).toEqual({ joint: 'Jaw', open: 18 });
    expect(m.sockets.mouth?.joint).toBe('Head');
    expect(m.obstacles?.clears).toBe(0.75);
    expect(byName.get('hurdle')?.air).toEqual([3, 19]);
    expect(byName.get('ball_bat')?.prop?.socket).toBe('paw_R');
    expect(asked).toEqual([FOX_URL, FAMILY_URL]);
    expect(sent.map((s) => [s.step, s.detail])).toEqual([['card.fetch', { cache: 'unknown' }]]);
    expect(pkg.file('clips/walk.glb')).toBe('/library/asset?rel=companions%2Fground-quadruped%2Ffox%2Fclips%2Fwalk.glb');
    expect(pkg.file(m.model.file)).toBe('/library/asset?rel=companions%2Fground-quadruped%2Ffox%2Fmodel%2Ffox-16k-q-colour.glb');
    expect(pkg.file('../../../outside.json')).toBeNull(); // a file stays inside its own companion
    expect(pkg.file('../../../../outside.json')).toBeNull();
    expect(pkg.file('clips/../../otherfox/clips/walk.glb')).toBeNull();
    expect(pkg.file('../family.json')).toBeNull(); // only the family lookup climbs
  });

  it('keeps only typed keys: the package author\'s prose and blocks the port does not read are dropped, never carried', async () => {
    serveByPath(foxFiles({ ...fox(), surprise: { anything: 1 } }));
    const pkg = await readAny(FOX_URL);
    if (pkg?.manifest !== 2) throw new Error('not v2');
    for (const key of ['note', 'models', 'rigSource', 'bendTest', 'authored', 'surprise']) expect(pkg.companion, key).not.toHaveProperty(key);
    expect(pkg.companion.transitions).not.toHaveProperty('note');
    expect(pkg.companion.cycle).not.toHaveProperty('tour_note');
    expect(pkg.companion.alerts).not.toHaveProperty('reactions_note');
    expect(pkg.companion.clips.find((c) => c.name === 'stand')).not.toHaveProperty('note');
    expect(pkg.skeleton).not.toHaveProperty('clipRules');
  });

  it('a manifest number this engine does not read is no package, with one line, and the step ends', async () => {
    serveByPath(foxFiles({ ...fox(), manifest: 3 }));
    const { lt, sent } = timer();
    const lines: string[] = [];
    expect(await readAny(FOX_URL, (level, msg) => lines.push(`${level} ${msg}`), lt)).toBeNull();
    expect(lines).toEqual(['warn companion manifest 3 is not one this engine reads (a v1 card, or manifest 2)']);
    expect(sent.map((s) => s.step)).toEqual(['card.fetch']);
  });

  it('a clip file with .. refuses the manifest, with the reason', async () => {
    const c = fox() as { clips: { name: string; file: string }[] };
    c.clips.find((x) => x.name === 'walk')!.file = '../../../props/d3/prop.glb';
    serveByPath(foxFiles(c));
    const lines: string[] = [];
    expect(await readAny(FOX_URL, (level, msg) => lines.push(`${level} ${msg}`))).toBeNull();
    expect(lines).toEqual(["warn companion manifest refused: clip 'walk'.file is not a path inside the companion's folder"]);
  });

  it('shading, exaggerate, springs and sway are read as data (port S4), their prose dropped', async () => {
    const springs = { note: 'prose', floor: 0, follow: 0.85, chains: [{ name: 'tail', joints: ['Tail2', 'Tail3', 'Tail4'], end: [0, 0.235, -0.495], stiffness: [1.8, 1.3, 1], drag: 0.45, gravity: 0.08, radius: 0.03, limit: [5, 9, 13], floor: true }] };
    serveByPath(foxFiles({ ...fox(), shading: { mode: 'toon', bands: [0.6, 1] }, springs, sway: { amount: 0.8, inertia: 1 }, exaggerate: { amount: 1.2, joints: ['Head'] } }));
    const lines: string[] = [];
    const pkg = await readAny(FOX_URL, (level, msg) => lines.push(`${level} ${msg}`));
    expect(lines).toEqual([]);
    if (pkg?.manifest !== 2) throw new Error('not v2');
    expect(pkg.companion.shading).toEqual({ mode: 'toon', bands: [0.6, 1] });
    expect(pkg.companion.sway).toEqual({ amount: 0.8, inertia: 1 });
    expect(pkg.companion.exaggerate).toEqual({ amount: 1.2, joints: ['Head'] });
    const { note: _, ...typed } = springs;
    expect(pkg.companion.springs).toEqual(typed);
  });

  it('a springs chain naming a collider it lacks refuses the manifest, with the reason', async () => {
    serveByPath(foxFiles({ ...fox(), springs: { chains: [{ name: 'tail', joints: ['Tail4'], colliders: ['hip'] }] } }));
    const lines: string[] = [];
    expect(await readAny(FOX_URL, (level, msg) => lines.push(`${level} ${msg}`))).toBeNull();
    expect(lines).toEqual(["warn companion manifest refused: springs chain 'tail' names collider 'hip', which is no collider"]);
  });

  it('a missing family, a family of another name, or one outside the library is no package, with the reason', async () => {
    const lines: string[] = [];
    const log = (level: string, msg: string) => { lines.push(`${level} ${msg}`); };
    serveByPath({ 'companions/ground-quadruped/fox/companion.json': fox() });
    expect(await readAny(FOX_URL, log)).toBeNull();
    serveByPath(foxFiles(fox(), { ...family(), family: 'winged-quadruped' }));
    expect(await readAny(FOX_URL, log)).toBeNull();
    serveByPath(foxFiles({ ...fox(), skeleton: { family: '../../../../x.json', root: 'Root', joints: 33 } }));
    expect(await readAny(FOX_URL, log)).toBeNull();
    expect(lines).toEqual([
      "warn companion 'fox': family '../family.json' refused: it does not load",
      "warn companion 'fox': family '../family.json' refused: it is 'winged-quadruped', the manifest's family is 'ground-quadruped'",
      "warn companion manifest refused: skeleton.family is not '../family.json'",
    ]);
  });

  itD3('a v1 card is still read as v1 through the same door, with no manifest field or with manifest: 1', async () => {
    serve({ 'creature.json': d3('creature.json') });
    expect((await readAny(CARD_URL))?.manifest).toBe(1);
    const lines: string[] = [];
    serve({ 'creature.json': { ...(d3('creature.json') as object), manifest: 1 } });
    const pkg = await readAny(CARD_URL, (level, msg) => lines.push(`${level} ${msg}`));
    expect(pkg?.manifest).toBe(1);
    expect(pkg?.id).toBe('d3');
    expect(lines).toEqual([]);
  });
});

describe('besideFile', () => {
  it('resolves inside an encoded rel= URL, on a plain path, and refuses a path that leaves the root', () => {
    expect(besideFile(FOX_URL, '../family.json')).toBe(FAMILY_URL);
    expect(besideFile('/companions/ground-quadruped/fox/companion.json?v=1', '../family.json')).toBe('/companions/ground-quadruped/family.json?v=1');
    expect(besideFile(FOX_URL, '/etc/passwd')).toBeNull();
    expect(besideFile(FOX_URL, 'C:/x.json')).toBeNull();
    expect(besideFile(FOX_URL, '..\\x.json')).toBeNull();
    expect(besideFile('/a/companion.json', '../../x.json')).toBeNull();
  });
  it('a bad percent escape in the rel= parameter is no path, never a throw', () => {
    expect(besideFile('/library/asset?rel=companions%2Fx%E0%A4%A%2Fcompanion.json', '../family.json')).toBeNull();
  });
});
