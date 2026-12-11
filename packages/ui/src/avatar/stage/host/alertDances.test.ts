// Alert dances, with several
// per kind (a fox package brings five or six dances per alert kind): each alert picks ONE dance from its kind's list
// and LOOPS it while the voice reads, each repeat chosen by the window's `next` from that dance and its short end bars
// (`variantsOf`, never the kind's other dances); when the voice stops the bar under way is cut to base (`cutToBase`)
// within half a second. A mood genre on the alert reaches the face (`emote`). The fox's tracked files, its clips
// re-dealt as a five-dance package the way a fox package lays one out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { CompanionManifest, ManifestClip } from '@nakama/contracts/companion';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { BEAT_S, MOVE_WINDOW_MIN_S, SPEECH_PAUSE_S } from '../moves/moveWindow.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxSkeleton } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';
import { plainObsStage } from '../worlds.testkit.ts';

const WORLD = plainObsStage();
const FPS = 60, DT = 1 / FPS;
const QUIET = { speaking: false, level: 0, live: false };

/** Five dances per dancing kind and one short bar that ends a dance, from the fox's own one-shots (a real package's shape). */
const DEAL: Record<'sub' | 'cheer', Array<[string, string]>> = {
  sub: [['dance_a', 'event_sub'], ['dance_b', 'stretch'], ['dance_c', 'look'], ['dance_d', 'event_raid'], ['dance_e', 'event_cheer']],
  cheer: [['dance_f', 'tail_wag'], ['dance_g', 'head_tilt'], ['dance_h', 'play_bow'], ['dance_i', 'event_follow'], ['dance_j', 'stretch']],
};
const POP: [string, string] = ['dance_pop', 'shake'];

/** `seconds`: every dance stretched to this length (an 8 s reaction, a 3 s loop); `pop` false: no short end bar. */
async function dancer(opts: { seconds?: number; pop?: boolean } = {}): Promise<V2Engine> {
  const { man, clips } = await foxClips();
  const card = (n: string) => man.clips.find((c) => c.name === n)!;
  const extra: ManifestClip[] = [], more = new Map(clips);
  const add = (name: string, from: string, variants: string[], stretch = false) => {
    const c = clips.get(from)!.clone(); c.name = name;
    const k = stretch && opts.seconds ? opts.seconds / c.duration : 1;
    if (k !== 1) { for (const t of c.tracks) t.times = t.times.map((x) => x * k); c.duration *= k; }
    extra.push({ ...card(from), name, kind: 'event', variants, ...(k !== 1 ? { frames: Math.round(card(from).frames * k) } : {}) });
    more.set(name, c);
  };
  for (const kind of ['sub', 'cheer'] as const) {
    const names = DEAL[kind].map((d) => d[0]);
    for (const [name, from] of DEAL[kind]) add(name, from, opts.pop === false ? names : [...names, POP[0]], true);
  }
  if (opts.pop !== false) add(POP[0], POP[1], [POP[0]]);
  const m: CompanionManifest = {
    ...man, clips: [...man.clips, ...extra],
    alerts: { ...man.alerts, reactions: { ...man.alerts.reactions, sub: DEAL.sub.map((d) => d[0]), cheer: DEAL.cheer.map((d) => d[0]) } },
  };
  return new V2Engine(m, more, await foxSkeleton(), { random: seededRandom(3) });
}

/** The test's clock (the voice's `endsAt` is epoch ms): it moves only with the frames. */
let ms = 5_000_000;
beforeEach(() => { ms = 5_000_000; vi.spyOn(Date, 'now').mockImplementation(() => ms); });
afterEach(() => { vi.restoreAllMocks(); });

const stage = async (opts: { seconds?: number; pop?: boolean } = {}) => {
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log: () => {} } as never);
  host.setEnergy('lively', 'everywhere');
  const e = await dancer(opts);
  host.attachEngine(e);
  host.layout({ widthPx: 1920, heightPx: 1080 });
  const w = host.v2Frame!.walk!;
  host.v2Commands!.goTo(0, (w.z[0] + w.z[1]) / 2);
  for (let f = 0; f < 20 * FPS && e.going; f++) { ms += DT * 1000; host.update(DT); }
  for (let f = 0; f < FPS / 2; f++) { ms += DT * 1000; host.update(DT); }
  return { host, e };
};
/** Frames from now: the voice speaks until `speakUntil` seconds (with its planned end reported when `endsAt`). */
const film = (host: StageHost, e: V2Engine, seconds: number, speakUntil: number, endsAt = false) => {
  const clips: string[] = [], end = ms + speakUntil * 1000;
  for (let f = 0; f < seconds * FPS; f++) {
    const t = f * DT;
    host.speech(t < speakUntil ? { speaking: true, level: 0.5, live: true, ...(endsAt ? { endsAt: end } : {}) } : QUIET);
    ms += DT * 1000;
    host.update(DT);
    clips.push(e.state.clip);
  }
  return clips;
};
const isDance = (c: string) => c.startsWith('dance_');
const lastDance = (clips: string[]) => { for (let i = clips.length - 1; i >= 0; i--) if (isDance(clips[i]!)) return (i + 1) * DT; return 0; };

describe('an alert dances ONE of its kind\'s dances until the voice stops (v2)', () => {
  it('one dance per alert, looped through a 7 s line; the next alert of that kind picks another', async () => {
    const { host, e } = await stage();
    const asked = vi.spyOn(e, 'variantsOf');
    host.speech({ speaking: true, level: 0.5, live: true });
    const r = host.v2Commands!.alert('sub');
    expect(r.ok).toBe(true);
    const clips = film(host, e, 9, 7), danced = new Set(clips.filter(isDance));
    expect(danced.size).toBe(1); // one dance, never the kind's other four
    const one = [...danced][0]!;
    expect(DEAL.sub.map((d) => d[0])).toContain(one);
    expect(clips.slice(0, 7 * FPS).filter((c, i, a) => i > 0 && c === one && a[i - 1] !== one).length).toBeGreaterThanOrEqual(2); // looped
    expect(asked).toHaveBeenCalled();
    film(host, e, 2, 0);
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('sub');
    const again = new Set(film(host, e, 6, 4).filter(isDance));
    expect(again.size).toBe(1);
    expect([...again][0]).not.toBe(one);
  });

  it('the voice reports its end: the dance is over within half a second of it (the short bar fills the gap)', async () => {
    const { host, e } = await stage();
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('sub');
    for (const speak of [4.3, 5.1, 6.7]) {
      const clips = film(host, e, speak + 4, speak, true);
      expect(lastDance(clips)).toBeGreaterThanOrEqual(speak - BEAT_S);
      expect(lastDance(clips)).toBeLessThanOrEqual(speak + BEAT_S);
      expect(clips.at(-1)).not.toMatch(/^dance_/);
      film(host, e, 1, 0);
      host.speech({ speaking: true, level: 0.5, live: true });
      host.v2Commands!.alert('sub');
    }
  });

  it('no planned end (the flap, web speech): the bar under way is cut to base as the pause rule closes the window', async () => {
    const { host, e } = await stage();
    const cut = vi.spyOn(e, 'cutToBase');
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('cheer');
    const clips = film(host, e, 10, 4.8); // the window closes at 5.4 s, 0.75 s into a 1.53 s bar
    expect(lastDance(clips)).toBeGreaterThanOrEqual(4.8);
    expect(lastDance(clips)).toBeLessThanOrEqual(4.8 + SPEECH_PAUSE_S + 2 * DT); // cut as the pause rule closes it (a bar with under a beat left would finish)
    expect(cut).toHaveBeenCalled();
  });

  it('no speech: the minimum window, then cut (never a bar run on)', async () => {
    const { host, e } = await stage();
    host.v2Commands!.alert('sub');
    const clips = film(host, e, 8, 0);
    expect(lastDance(clips)).toBeGreaterThanOrEqual(MOVE_WINDOW_MIN_S - 0.1);
    expect(lastDance(clips)).toBeLessThanOrEqual(MOVE_WINDOW_MIN_S + BEAT_S + 2 * DT);
  });
});

describe('a mood on the alert reaches the face (v2)', () => {
  it('the genre picks one of the face\'s own emotions for the window, and lets it go when the window ends', async () => {
    const { host, e } = await stage();
    (e as unknown as { emotions: () => string[] }).emotions = () => ['happy', 'sad', 'calm'];
    const emote = vi.spyOn(e, 'emote').mockReturnValue(true);
    vi.spyOn(Math, 'random').mockReturnValue(0); // the genre's first candidate (sad's pool also holds a subdued calm: review 2's flake)
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('sub', 'sad');
    expect(emote).toHaveBeenCalledTimes(1);
    expect(emote.mock.calls[0]![0]).toBe('sad');
    film(host, e, 8, 4);
    expect(emote).toHaveBeenLastCalledWith('sad', 0);
  });
  it('no genre: the kind\'s default (a sub is happy); a face with none of the genre\'s emotions shows nothing', async () => {
    const { host, e } = await stage();
    (e as unknown as { emotions: () => string[] }).emotions = () => ['happy'];
    const emote = vi.spyOn(e, 'emote').mockReturnValue(true);
    host.v2Commands!.alert('sub');
    expect(emote.mock.calls[0]![0]).toBe('happy');
    film(host, e, 5, 0);
    emote.mockClear();
    host.v2Commands!.alert('sub', 'angry');
    expect(emote).not.toHaveBeenCalled();
  });
});

// Fix round 1 (review findings 3 to 7, 2026-11-17), each with the review's own input as the failing case.
describe('fix round 1: the alert\'s FIRST reaction ends with the voice (finding 3)', () => {
  it('an 8 s reaction against a 4 s voice that reports its end: over within half a second of it', async () => {
    const { host, e } = await stage({ seconds: 8 });
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('sub');
    const clips = film(host, e, 10, 4, true);
    expect(lastDance(clips)).toBeGreaterThanOrEqual(4 - BEAT_S);
    expect(lastDance(clips)).toBeLessThanOrEqual(4 + BEAT_S);
  });
  it('the same reaction with no planned end: cut as the pause rule closes the window', async () => {
    const { host, e } = await stage({ seconds: 8 });
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('sub');
    const clips = film(host, e, 10, 4);
    expect(lastDance(clips)).toBeGreaterThanOrEqual(4);
    expect(lastDance(clips)).toBeLessThanOrEqual(4 + SPEECH_PAUSE_S + 2 * DT);
  });
  it('a planned line shorter than the 3 s minimum: the dance ends with the line, not at 3 s', async () => {
    const { host, e } = await stage({ seconds: 8 });
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('cheer'); // a grounded dance (the sub's first is a jump, in the air at 1.4 s: that stop waits to land)
    const clips = film(host, e, 6, 1.4, true);
    expect(lastDance(clips)).toBeGreaterThanOrEqual(1.4 - BEAT_S);
    expect(lastDance(clips)).toBeLessThanOrEqual(1.4 + BEAT_S);
  });
  it('the voice stops while it is in the air: the stop is held and fires on landing', async () => {
    const { host, e } = await stage({ seconds: 8 });
    const real = e.underWay.bind(e), landsAt = ms + 5500;
    vi.spyOn(e, 'underWay').mockImplementation(() => { const u = real(); return u && { ...u, airborne: ms < landsAt }; });
    const cut = vi.spyOn(e, 'cutToBase');
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('sub');
    const clips = film(host, e, 10, 4, true);
    expect(cut).toHaveBeenCalled();
    expect(lastDance(clips)).toBeGreaterThanOrEqual(5.5 - 2 * DT); // never cut in the air
    expect(lastDance(clips)).toBeLessThanOrEqual(5.5 + 2 * DT); // cut as it lands
  });
});

describe('fix round 1: no end bar fits the time left (finding 4)', () => {
  it('a 3 s loop with no short bar and 2 s of voice left: it keeps dancing and is cut at the voice\'s end', async () => {
    const { host, e } = await stage({ seconds: 3, pop: false });
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('sub');
    const clips = film(host, e, 8, 5, true);
    expect(lastDance(clips)).toBeGreaterThanOrEqual(5 - BEAT_S);
    expect(lastDance(clips)).toBeLessThanOrEqual(5 + BEAT_S);
  });
});

const FOX_FACE = ['happy', 'sad', 'angry', 'surprised', 'calm'];
const faced = (e: V2Engine, have: string[] = FOX_FACE) => {
  (e as unknown as { emotions: () => string[] }).emotions = () => have;
  vi.spyOn(Math, 'random').mockReturnValue(0); // each genre's first candidate (sad's pool also holds a subdued calm)
  return vi.spyOn(e, 'emote').mockReturnValue(true);
};

describe('fix round 1: overlapping alerts (finding 5)', () => {
  it('a queued alert keeps its own mood and dance, and takes the window when its reaction starts', async () => {
    const { host, e } = await stage();
    const emote = faced(e);
    host.speech({ speaking: true, level: 0.5, live: true });
    expect(host.v2Commands!.alert('sub', 'happy').ok).toBe(true);
    const first = e.state.clip;
    expect(host.v2Commands!.alert('cheer', 'sad').reason).toMatch(/waits/);
    const clips = film(host, e, 9, 8);
    const at = clips.findIndex((c) => isDance(c) && c !== first), second = clips[at]!;
    expect(DEAL.cheer.map((d) => d[0])).toContain(second);
    expect(clips.slice(at).includes(first)).toBe(false); // the first alert's dance never comes back
    expect(clips.slice(at).filter((c, i, a) => i > 0 && c === second && a[i - 1] !== second).length).toBeGreaterThanOrEqual(1); // looped
    const calls = emote.mock.calls.map((c) => `${c[0]}:${c[1] === 0 ? 'off' : 'on'}`);
    expect(calls.slice(0, 3)).toEqual(['happy:on', 'happy:off', 'sad:on']);
    expect(calls.at(-1)).toBe('sad:off');
  });

  // Fix round 2 (review 2, finding 5): A/happy plays, B/sad and C/angry wait; it goes away, A and B finish unseen, and it
  // comes back while C reacts. C opened with B's sad when the waiting moods were kept in order; keyed by each alert's
  // own seq, C gets angry and nothing of B is left.
  it('three alerts across an away and return: the reaction it comes back to wears its OWN mood', async () => {
    const { host, e } = await stage({ seconds: 8 }); // long reactions: C is still under way after the walk back
    const emote = faced(e), answered = vi.spyOn(e, 'alert');
    host.speech({ speaking: true, level: 0.5, live: true });
    expect(host.v2Commands!.alert('sub', 'happy').ok).toBe(true);
    expect(host.v2Commands!.alert('cheer', 'sad').reason).toMatch(/waits/);
    expect(host.v2Commands!.alert('sub', 'angry').reason).toMatch(/waits/);
    const cSeq = answered.mock.results[2]!.value.seq as number;
    film(host, e, 0.3, 5);
    expect(host.leaveStage('left').ok).toBe(true);
    for (let f = 0; f < 30 * FPS && e.reaction()?.seq !== cSeq; f++) { host.speech(QUIET); ms += DT * 1000; host.update(DT); }
    expect(e.reaction()?.seq).toBe(cSeq); // A and B ended while it was away; C reacts
    expect(host.comeBack()).toBe(true);
    film(host, e, 0.2, 5);
    const raised = emote.mock.calls.filter((c) => c[1] !== 0).map((c) => c[0]);
    expect(raised).toEqual(['happy', 'angry']); // B's sad never shows; C wears angry
    expect(emote).toHaveBeenCalledWith('happy', 0); // A's face went with it when it left
    expect((host.v2Commands as unknown as { queued: Map<number, unknown> }).queued.size).toBe(0); // nothing stale left
  });
});

describe('fix round 1: every raised face is let go (finding 6)', () => {
  it('the window ends because it went away: the face goes with it', async () => {
    const { host, e } = await stage();
    const emote = faced(e);
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('sub', 'sad');
    film(host, e, 0.5, 5);
    host.leaveStage('left');
    film(host, e, 0.5, 5);
    expect(emote).toHaveBeenLastCalledWith('sad', 0);
  });
  it('the stage detaches mid-window: the outgoing engine lets the face go', async () => {
    const { host, e } = await stage();
    const emote = faced(e);
    host.speech({ speaking: true, level: 0.5, live: true });
    host.v2Commands!.alert('sub', 'sad');
    film(host, e, 0.5, 5);
    host.detach();
    expect(emote).toHaveBeenLastCalledWith('sad', 0);
    expect(emote.mock.calls.filter((c) => c[1] !== 0).length).toBe(emote.mock.calls.filter((c) => c[1] === 0).length);
  });
});

describe('fix round 1: the companion\'s own emotion names (finding 7)', () => {
  it('mood calm on a fox face (happy, sad, angry, surprised, calm) shows calm; a face with only calm too', async () => {
    const { host, e } = await stage();
    let emote = faced(e);
    host.v2Commands!.alert('sub', 'calm');
    expect(emote.mock.calls[0]![0]).toBe('calm');
    film(host, e, 5, 0);
    emote.mockRestore();
    emote = faced(e, ['calm']);
    host.v2Commands!.alert('sub', 'calm');
    expect(emote.mock.calls[0]![0]).toBe('calm');
  });
});
