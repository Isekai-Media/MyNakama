// LT1 (the frozen load-time contract): the page's load steps, each a real start and end,
// sent once per page load as `loadStep` over the hub socket, held until the socket takes them.
import { describe, it, expect } from 'vitest';
import { LoadTimer, cacheOf, resourceCache, loadSourceFor, modelSteps, newRunId, type LoadStepMessage } from './loadTimer.ts';

function timer(opts: { accept?: () => boolean } = {}) {
  const sent: LoadStepMessage[] = [];
  let t = 0;
  const lt = new LoadTimer({ source: 'overlay', run: 'run-1', origin: 1_000_000, now: () => t });
  lt.setSink((m) => { if (opts.accept && !opts.accept()) return false; sent.push(m); return true; });
  return { lt, sent, at: (ms: number) => { t = ms; } };
}

describe('a step', () => {
  it('is one LT1 message: its start on the epoch clock (the page origin plus the start), its duration, its detail', () => {
    const { lt, sent, at } = timer();
    at(120); lt.begin('model.fetch');
    at(470.25); lt.end('model.fetch', { bytes: 87_563_816, cache: 'cold' });
    expect(sent).toEqual([{ v: 1, evt: 'loadStep', source: 'overlay', run: 'run-1', step: 'model.fetch', startEpochMs: 1_000_120, durationMs: 350.3, detail: { bytes: 87_563_816, cache: 'cold' } }]);
  });
  it('a span takes its own start and end; no detail leaves the field out', () => {
    const { lt, sent } = timer();
    lt.span('page.code', 0, 812.04);
    expect(sent).toEqual([{ v: 1, evt: 'loadStep', source: 'overlay', run: 'run-1', step: 'page.code', startEpochMs: 1_000_000, durationMs: 812 }]);
  });
  it('is sent at most once per page load: a second begin keeps the first start, a second end is dropped', () => {
    const { lt, sent, at } = timer();
    at(10); lt.begin('socket.open');
    at(20); lt.begin('socket.open');
    at(30); lt.end('socket.open');
    at(40); lt.begin('socket.open');
    at(50); lt.end('socket.open');
    expect(sent.map((m) => [m.step, m.startEpochMs, m.durationMs])).toEqual([['socket.open', 1_000_010, 20]]);
  });
  it('an end with no begin sends nothing (no timer is invented)', () => {
    const { lt, sent } = timer();
    lt.end('scene.wait');
    expect(sent).toEqual([]);
    expect(lt.sent('scene.wait')).toBe(false);
  });
  it('a duration that is not finite and at least 0 is dropped', () => {
    const { lt, sent } = timer();
    lt.span('gl.context', 50, 40);
    lt.span('world.load', 0, Number.NaN);
    expect(sent).toEqual([]);
  });
  it('a detail keeps only a finite byte count of at least 0 and a known cache word', () => {
    const { lt, sent } = timer();
    lt.span('card.fetch', 0, 1, { bytes: -1, cache: 'unknown' });
    lt.span('model.load', 0, 1, { bytes: Number.POSITIVE_INFINITY });
    expect(sent[0]!.detail).toEqual({ cache: 'unknown' });
    expect(sent[1]!.detail).toBeUndefined();
  });
});

describe('the sink', () => {
  it('holds every step until the socket takes it, then sends them in order, each once', () => {
    let open = false;
    const { lt, sent } = timer({ accept: () => open });
    lt.span('page.code', 0, 5);
    lt.span('gl.context', 5, 9);
    expect(sent).toEqual([]);
    lt.flush();
    expect(sent).toEqual([]);
    open = true;
    lt.flush();
    lt.flush();
    expect(sent.map((m) => m.step)).toEqual(['page.code', 'gl.context']);
  });
  it('stops at the first refusal and keeps the rest for the next flush', () => {
    let room = 1;
    const { lt, sent } = timer({ accept: () => room-- > 0 });
    lt.span('page.code', 0, 5);
    lt.span('gl.context', 5, 9);
    expect(sent.map((m) => m.step)).toEqual(['page.code']);
    room = 5;
    lt.flush();
    expect(sent.map((m) => m.step)).toEqual(['page.code', 'gl.context']);
  });
  it('with no sink yet, a step waits', () => {
    const lt = new LoadTimer({ source: 'studio', run: 'r', origin: 0, now: () => 0 });
    lt.span('page.code', 0, 1);
    const got: string[] = [];
    lt.setSink((m) => { got.push(m.step); return true; });
    expect(got).toEqual(['page.code']);
  });
});

describe('cold or warm (resource timing, never a guess)', () => {
  const entry = (transferSize: number, encodedBodySize: number) => ({ transferSize, encodedBodySize }) as PerformanceResourceTiming;
  it('nothing on the wire with a body is the cache; a revalidation (headers only, a 304) is warm too; the whole body is cold', () => {
    expect(cacheOf(entry(0, 5000))).toBe('warm');
    expect(cacheOf(entry(300, 5000))).toBe('warm');
    expect(cacheOf(entry(5300, 5000))).toBe('cold');
  });
  it('a body smaller than a response header cannot be told apart (a 304 of a 136-byte file sends 300 bytes): unknown', () => {
    // Measured in Chromium, 2026-11-03: tolerances.json revalidated at transferSize 300, encodedBodySize 136.
    expect(cacheOf(entry(300, 136))).toBe('unknown');
    expect(cacheOf(entry(436, 136))).toBe('unknown');
    expect(cacheOf(entry(0, 136))).toBe('warm'); // nothing on the wire is still the cache
  });
  it('no entry, or one with every size hidden (cross-origin without Timing-Allow-Origin), is unknown', () => {
    expect(cacheOf(undefined)).toBe('unknown');
    expect(cacheOf(entry(0, 0))).toBe('unknown');
  });
  it('over several files: cold if any is cold, warm if all are warm, unknown otherwise; the latest entry per URL', () => {
    const table: Record<string, PerformanceResourceTiming[]> = {
      'http://h/a': [entry(9000, 5000), entry(0, 5000)],
      'http://h/b': [entry(0, 10)],
      'http://h/c': [entry(5300, 5000)],
    };
    const look = (u: string) => table[u] ?? [];
    expect(resourceCache(['http://h/a', 'http://h/b'], look)).toBe('warm');
    expect(resourceCache(['http://h/a', 'http://h/c'], look)).toBe('cold');
    expect(resourceCache(['http://h/a', 'http://h/missing'], look)).toBe('unknown');
    expect(resourceCache([], look)).toBe('unknown');
  });
  it('a relative URL is looked up as the page resolves it', () => {
    const asked: string[] = [];
    resourceCache(['/api/avatar/library/asset?rel=x'], (u) => { asked.push(u); return []; }, 'http://127.0.0.1:3747/overlay/avatar');
    expect(asked).toEqual(['http://127.0.0.1:3747/api/avatar/library/asset?rel=x']);
  });
});

describe("the companion's model (fetched, then parsed)", () => {
  it('the fetch ends on the progress that reaches the total; the parse runs from there to the load; the whole is the model', () => {
    const { lt, sent, at } = timer();
    at(100);
    const m = modelSteps(lt, 'http://h/prop.glb', () => 600, () => 'cold');
    at(300); m.progress({ loaded: 40, total: 100, lengthComputable: true });
    at(600); m.progress({ loaded: 100, total: 100, lengthComputable: true });
    at(700); m.progress({ loaded: 100, total: 100, lengthComputable: true }); // a repeat changes nothing
    at(2100); m.parsed();
    expect(sent.map((x) => [x.step, x.startEpochMs - 1_000_000, x.durationMs, x.detail])).toEqual([
      ['model.fetch', 100, 500, { bytes: 100, cache: 'cold' }],
      ['model.parse', 600, 1500, undefined],
      ['model.load', 100, 2000, { bytes: 100, cache: 'cold' }],
    ]);
  });
  it('no total (a stream with no length): no fetch and no parse are invented, the whole model still is', () => {
    const { lt, sent, at } = timer();
    at(0);
    const m = modelSteps(lt, 'u', () => 0, () => 'unknown');
    m.progress({ loaded: 50, total: 0, lengthComputable: false });
    at(900); m.parsed();
    expect(sent.map((x) => x.step)).toEqual(['model.load']);
    expect(sent[0]!.detail).toEqual({ cache: 'unknown' });
  });
  it('a model that never loads sends nothing', () => {
    const { lt, sent } = timer();
    const m = modelSteps(lt, 'u', () => 0, () => 'cold');
    m.progress({ loaded: 10, total: 10, lengthComputable: true });
    expect(sent).toEqual([]);
  });
});

describe('the page', () => {
  it('the OBS source is the overlay, its studio preview (?preview=1) the studio, the studio canvas the studio', () => {
    expect(loadSourceFor('overlay', '?persona=p')).toBe('overlay');
    expect(loadSourceFor('overlay', '?persona=p&preview=1')).toBe('studio');
    expect(loadSourceFor('studio', '')).toBe('studio');
  });
  it('a run id is fresh per page load', () => {
    const a = newRunId(), b = newRunId();
    expect(a).toMatch(/\S{8,}/);
    expect(a).not.toBe(b);
  });
});
