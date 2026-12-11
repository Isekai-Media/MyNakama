/**
 * The page's load timer (LT1, the frozen load-time contract): each step of a page's
 * load, from its real start to its real end, sent ONCE per page load as a `loadStep` message over the hub socket
 * (useAvatarStage's, beside `log` and `latency`). Every page that builds a stage sends them: the OBS overlay
 * (`overlay`), its studio preview and the studio canvas (`studio`). The daemon stores and logs them (the app).
 *
 * The engine calls `begin` and `end` at the real events (the renderer, the actor, the hook); a step never begun is
 * never sent, a second begin keeps the first start, and a step is sent at most once. A step waits in the timer until
 * the socket takes it (the page's first steps end before the socket is open). Times are the page's `performance.now()`
 * clock; the message carries the start on the epoch clock (the page origin plus the start).
 */
import { isPreview } from '../lib/companionStudio.ts';
import type { LoadStep, LoadStepCache, LoadStepDetail, LoadStepSource } from '../api/avatar.ts';

export type { LoadStepDetail, LoadStepSource };
type LoadCache = LoadStepCache;
/** One timed step on the wire: the app's LT1 `LoadStep`, its step one of this page's names. */
export type LoadStepMessage = LoadStep & { step: LoadStepName };

/**
 * The page's steps (the survey in the Nakama Optimization hub names each one's start and end):
 * `page.code` the page origin to the stage hook's mount; `gl.context` the WebGL context; `socket.open` the hub socket;
 * `scene.wait` the socket open to the first scene with props (the page's scene chain); `world.load` a stage world's
 * geometry; `model.load` the companion's GLB, fetched and parsed (`model.fetch` to its last byte, `model.parse` from
 * there, the embedded images decoded); `card.fetch` its creature card and tolerances; `actor.build` its state machine;
 * `blink.atlases` the blink's textures; `frame.first` the first draw with the companion on stage (the GPU upload and the
 * shader compile); `load.total` the page origin to the end of that draw.
 */
const LOAD_STEPS = [
  'page.code', 'gl.context', 'socket.open', 'scene.wait', 'world.load', 'model.load', 'model.fetch', 'model.parse',
  'card.fetch', 'actor.build', 'blink.atlases', 'frame.first', 'load.total',
] as const;
type LoadStepName = (typeof LOAD_STEPS)[number];

/** What the engine calls at a step's real start and end (`at` on the page clock; now when left out). */
export interface LoadSteps {
  begin(step: LoadStepName, at?: number): void;
  end(step: LoadStepName, detail?: LoadStepDetail, at?: number): void;
}

/** Sends one message; false when it cannot now (the socket is not open): the message waits for the next flush. */
type LoadStepSink = (msg: LoadStepMessage) => boolean;

const round1 = (ms: number): number => Math.round(ms * 10) / 10;
const finiteCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const CACHE_WORDS: readonly LoadCache[] = ['cold', 'warm', 'unknown'];

export class LoadTimer implements LoadSteps {
  private readonly started = new Map<LoadStepName, number>();
  private readonly done = new Set<LoadStepName>();
  private readonly queue: LoadStepMessage[] = [];
  private sink: LoadStepSink | null = null;

  constructor(private readonly opts: { source: LoadStepSource; run: string; origin: number; now: () => number }) {}

  begin(step: LoadStepName, at: number = this.opts.now()): void {
    if (this.done.has(step) || this.started.has(step)) return;
    this.started.set(step, at);
  }

  end(step: LoadStepName, detail?: LoadStepDetail, at: number = this.opts.now()): void {
    const start = this.started.get(step);
    if (start === undefined || this.done.has(step)) return;
    this.started.delete(step);
    this.done.add(step);
    const durationMs = at - start;
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    const msg: LoadStepMessage = { v: 1, evt: 'loadStep', source: this.opts.source, run: this.opts.run, step, startEpochMs: round1(this.opts.origin + start), durationMs: round1(durationMs) };
    const d: LoadStepDetail = {};
    if (finiteCount(detail?.bytes)) d.bytes = detail.bytes;
    if (detail?.cache && CACHE_WORDS.includes(detail.cache)) d.cache = detail.cache;
    if (Object.keys(d).length) msg.detail = d;
    this.queue.push(msg);
    this.flush();
  }

  /** A step whose start and end are both known. */
  span(step: LoadStepName, startAt: number, endAt: number, detail?: LoadStepDetail): void {
    this.begin(step, startAt);
    this.end(step, detail, endAt);
  }

  /** Has this step been sent (or queued to send)? */
  sent(step: LoadStepName): boolean { return this.done.has(step); }

  setSink(sink: LoadStepSink | null): void { this.sink = sink; this.flush(); }

  /** Send what waits, in order, until the sink refuses one. */
  flush(): void {
    while (this.sink && this.queue.length) {
      if (!this.sink(this.queue[0]!)) return;
      this.queue.shift();
    }
  }
}

/** A body this small can be outweighed by a response's headers alone (Chromium: a 304 of a 136-byte file sent 300). */
const HEADER_BYTES_MAX = 1024;

/**
 * Cold or warm, from the browser's own resource timing: nothing on the wire with a body is the cache; fewer bytes on the
 * wire than the body is a revalidation (a 304: headers only), warm; the whole body is cold. A body under
 * HEADER_BYTES_MAX that crossed the wire cannot be told apart (headers alone may outweigh it), and no entry, or one whose
 * sizes are all hidden (cross-origin without Timing-Allow-Origin), is unknown.
 */
export function cacheOf(entry: Pick<PerformanceResourceTiming, 'transferSize' | 'encodedBodySize'> | undefined): LoadCache {
  if (!entry || (entry.transferSize === 0 && entry.encodedBodySize === 0)) return 'unknown';
  if (entry.transferSize === 0) return 'warm';
  if (entry.encodedBodySize < HEADER_BYTES_MAX) return 'unknown';
  return entry.transferSize < entry.encodedBodySize ? 'warm' : 'cold';
}

type EntryLookup = (url: string) => readonly PerformanceResourceTiming[];
const pageEntries: EntryLookup = (url) => (typeof performance !== 'undefined' && performance.getEntriesByName ? performance.getEntriesByName(url, 'resource') as PerformanceResourceTiming[] : []);
const pageBase = (): string | undefined => (typeof location !== 'undefined' ? location.href : undefined);

/** Over several files (each URL's latest entry): cold if any is cold, warm if all are warm, unknown otherwise. */
export function resourceCache(urls: readonly string[], lookup: EntryLookup = pageEntries, base: string | undefined = pageBase()): LoadCache {
  if (!urls.length) return 'unknown';
  const words = urls.map((u) => {
    let abs = u;
    try { abs = new URL(u, base).href; } catch { /* keep it as given */ }
    return cacheOf(lookup(abs).at(-1));
  });
  if (words.includes('cold')) return 'cold';
  return words.every((w) => w === 'warm') ? 'warm' : 'unknown';
}

/** A GLTFLoader progress event (its fields the timer reads). */
interface LoadProgress { loaded: number; total: number; lengthComputable: boolean }

/**
 * The companion's model on the timer: `model.load` and `model.fetch` begin now; the fetch ends on the progress event
 * whose bytes reach the total (the last chunk is in) and `model.parse` runs from there (the GLB parse and its embedded
 * images' decode) to `parsed()`, which ends `model.load`. Without a total no fetch or parse is sent, only the whole.
 * The cache word is read at the end (the browser's resource entry exists once the body is in).
 */
export function modelSteps(steps: LoadSteps, url: string, now: () => number = () => performance.now(), cache: (url: string) => LoadCache = (u) => resourceCache([u])): { progress(e: LoadProgress): void; parsed(): void } {
  steps.begin('model.load');
  steps.begin('model.fetch');
  let fetchedAt: number | null = null;
  let bytes: number | undefined;
  return {
    progress(e) {
      if (fetchedAt !== null || !e.lengthComputable || !(e.total > 0) || e.loaded < e.total) return;
      fetchedAt = now();
      bytes = e.total;
      steps.begin('model.parse', fetchedAt);
    },
    parsed() {
      const detail: LoadStepDetail = { cache: cache(url), ...(bytes !== undefined ? { bytes } : {}) };
      if (fetchedAt !== null) {
        steps.end('model.fetch', detail, fetchedAt);
        steps.end('model.parse');
      }
      steps.end('model.load', detail);
    },
  };
}

/** The page's LT1 source: the OBS overlay, or the studio (its preview, `?preview=1` on the overlay page, and its canvas). */
export function loadSourceFor(stageSource: 'studio' | 'overlay', search: string): LoadStepSource {
  return stageSource === 'overlay' && !isPreview(new URLSearchParams(search)) ? 'overlay' : 'studio';
}

/** One id per page load. */
export function newRunId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
