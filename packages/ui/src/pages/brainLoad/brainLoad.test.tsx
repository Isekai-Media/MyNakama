/** The spool-up display: one test per state the frozen contract names, loaded, and a failed read. */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import type { BrainLoad, BrainLoadSeat, VoiceSpool } from '../../api/brainLoad.ts';
import { describeLoad, STEP_DESCRIPTION, pollBrainLoad, LOAD_POLL_MS, LOAD_RETRY_MS, LOAD_IDLE_MS, VOICE_UNHEARD_MS, type LoadRead } from './loadView.ts';

const seat = (over: Partial<BrainLoadSeat> = {}): BrainLoadSeat => ({ id: 'data', step: 'starting', text: 'starting its CLI', forMs: 3_000, late: false, ...over });
const load = (seats: BrainLoadSeat[], loaded = false, holding = seats.filter((s) => s.step !== 'ready').map((s) => s.id), voice: VoiceSpool = 'off'): BrainLoad => ({ v: 1, loaded, holding, seats, voice });

describe('each state the contract names', () => {
  it('starting: loading, with the daemon\'s text and the step\'s description', () => {
    const v = describeLoad(load([seat()]));
    expect(v.status).toBe('loading');
    expect(v.rows[0]).toMatchObject({ id: 'data', step: 'starting', text: 'starting its CLI', description: STEP_DESCRIPTION.starting, holding: false });
    expect(v.line).toBe('Loading: Data Scientist: starting its CLI (3 s).');
    expect(v.line).toContain('starting its CLI');
  });
  it('briefed: still loading', () => {
    const v = describeLoad(load([seat({ step: 'briefed', text: 'has its brief, waiting for its check-in', forMs: 12_000 })]));
    expect(v.status).toBe('loading');
    expect(v.rows[0]!.description).toBe(STEP_DESCRIPTION.briefed);
    expect(v.line).toBe('Loading: Data Scientist: has its brief, waiting for its check-in (12 s).');
  });
  it('ready (checked in): the row reads checked in and ready', () => {
    const v = describeLoad(load([seat({ step: 'ready', text: 'checked in and ready', forMs: 1_000 })], true, []));
    expect(v.status).toBe('ready');
    expect(v.rows[0]!.description).toBe(STEP_DESCRIPTION.ready);
    expect(STEP_DESCRIPTION.ready).toMatch(/checked in/);
  });
  it('silent: named as the one holding things up, even once loaded', () => {
    const v = describeLoad(load([seat({ step: 'silent', text: 'checked in earlier, not heard from since', forMs: 130_000 })], true, []));
    expect(v.status).toBe('holding');
    expect(v.holding).toEqual(['data']);
    expect(v.rows[0]!.holding).toBe(true);
    expect(v.line).toBe('Held up by Data Scientist: checked in earlier, not heard from since (2 min).');
    expect(v.line).toContain('Held up by Data Scientist');
  });
  it('late: a seat past 45 s is named as holding things up', () => {
    const v = describeLoad(load([seat({ step: 'briefed', text: 'has its brief, waiting for its check-in', forMs: 52_000, late: true }), seat({ id: 'chat', step: 'ready', text: 'checked in and ready' })], false, ['data']));
    expect(v.status).toBe('holding');
    expect(v.holding).toEqual(['data']);
    expect(v.line).toBe('Held up by Data Scientist: has its brief, waiting for its check-in (52 s).');
    expect(v.rows.find((r) => r.id === 'chat')!.holding).toBe(false);
  });
  it('two seats holding things up are both named', () => {
    const v = describeLoad(load([seat({ late: true, forMs: 50_000 }), seat({ id: 'chat', step: 'silent', text: 'checked in earlier, not heard from since', forMs: 125_000 })], false, ['data']));
    expect(v.holding).toEqual(['data', 'chat']);
    expect(v.line).toMatch(/^Held up by Data Scientist, Chat:/);
  });
});

describe('loaded and unknown', () => {
  it('loaded true: ready, in one line', () => {
    const v = describeLoad(load([seat({ step: 'ready', text: 'checked in and ready' })], true, []));
    expect(v.line).toBe('Ready: every CLI has checked in.');
    expect(v.line).toContain('Ready: every CLI has checked in.');
  });
  it('loaded with no seats (nothing to check in): nothing is loading', () => {
    expect(describeLoad(load([], true, [])).line).toBe('Ready: nothing is loading.');
  });
  it('a route that fails reads as unknown, never as ready', () => {
    const v = describeLoad(null);
    expect(v.status).toBe('unknown');
    expect(v.line).toBe('Load state unknown.');
    expect(v.line).not.toMatch(/ready/i);
    expect(v.line).not.toMatch(/ready/i);
  });
  it('loaded false with nothing reported yet is loading, not ready', () => {
    expect(describeLoad(load([], false, [])).status).toBe('loading');
  });
});

// Phase 2, slice A (2026-11-18): Ready only once the voice has spoken its first line.
describe('the voice', () => {
  const checkedIn = [seat({ step: 'ready', text: 'checked in and ready' })];
  it('every seat checked in but the voice has not spoken: still loading, waiting for the voice', () => {
    const v = describeLoad(load(checkedIn, true, [], 'waiting'));
    expect(v.status).toBe('loading');
    expect(v.line).toBe("Loading: waiting for the voice's first line.");
    expect(v.voice).toBe('waiting');
  });
  it('the voice spoke: ready', () => {
    const v = describeLoad(load(checkedIn, true, [], 'spoke'));
    expect(v.status).toBe('ready');
    expect(v.line).toBe('Ready: every CLI has checked in and the voice has spoken.');
  });
  it('a seat holding things up is still named first while the voice waits', () => {
    expect(describeLoad(load([seat({ step: 'silent', text: 'quiet', forMs: 130_000 })], true, [], 'waiting')).status).toBe('holding');
  });
  it('the voice off (no On yet, or an older daemon): the seats alone decide, as before', () => {
    expect(describeLoad(load(checkedIn, true, [], 'off')).status).toBe('ready');
  });
});

// Fix round (review finding 1, part b): audio that never plays must not keep the page loading for good.
describe('the voice that never speaks', () => {
  const checkedIn = [seat({ step: 'ready', text: 'checked in and ready' })];
  it('waited past the limit: ready, with the warning in the line', () => {
    const v = describeLoad({ ...load(checkedIn, true, [], 'waiting'), voiceUnheard: true });
    expect(v.status).toBe('ready');
    expect(v.line).toBe('Ready: every CLI has checked in. The voice has not spoken yet.');
  });
  it('the poll marks the read unheard once the voice has waited the named limit, then drops to the idle pace', async () => {
    expect(VOICE_UNHEARD_MS).toBe(30_000);
    let now = 0;
    const seen: LoadRead[] = []; const waits: number[] = [];
    let pending: (() => void) | null = null;
    const waiting = load(checkedIn, true, [], 'waiting');
    pollBrainLoad({ read: async () => waiting, onState: (s) => seen.push(s!), now: () => now, schedule: (fn, ms) => { waits.push(ms); pending = fn; return () => undefined; } });
    const step = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
    await step();
    now = VOICE_UNHEARD_MS - 1; pending!(); await step();
    now = VOICE_UNHEARD_MS; pending!(); await step();
    expect(seen.map((s) => s.voiceUnheard ?? false)).toEqual([false, false, true]);
    expect(waits).toEqual([LOAD_POLL_MS, LOAD_POLL_MS, LOAD_IDLE_MS]);
  });
  it('a new wait (the voice spoke, then waits again after an Off and On) starts its own clock', async () => {
    let now = 0; const reads = [load(checkedIn, true, [], 'waiting'), load(checkedIn, true, [], 'spoke'), load(checkedIn, true, [], 'waiting')];
    const seen: LoadRead[] = []; let pending: (() => void) | null = null;
    pollBrainLoad({ read: async () => reads.shift() ?? load(checkedIn, true, [], 'waiting'), onState: (s) => seen.push(s!), now: () => now, schedule: (fn) => { pending = fn; return () => undefined; } });
    const step = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
    await step(); now = 20_000; pending!(); await step(); now = 40_000; pending!(); await step();
    expect(seen[2]!.voiceUnheard ?? false).toBe(false);
  });
});

describe('polling', () => {
  function harness(replies: Array<BrainLoad | null>) {
    const seen: Array<BrainLoad | null> = [];
    const waits: number[] = [];
    let pending: (() => void) | null = null;
    const stop = pollBrainLoad({
      read: async () => (replies.length ? replies.shift()! : null),
      onState: (s) => seen.push(s),
      schedule: (fn, ms) => { waits.push(ms); pending = fn; return () => { pending = null; }; },
    });
    const step = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); const p = pending; pending = null; p?.(); for (let i = 0; i < 5; i++) await Promise.resolve(); };
    return { seen, waits, step, stop, scheduled: () => pending !== null };
  }
  it('polls every second while loaded is false, then slowly (never stopping) once it is true', async () => {
    const h = harness([load([seat()]), load([seat({ step: 'briefed' })]), load([seat({ step: 'ready' })], true, [])]);
    await h.step(); await h.step(); await h.step();
    expect(h.seen.slice(0, 3).map((s) => s?.loaded)).toEqual([false, false, true]);
    expect(h.waits.slice(0, 3)).toEqual([LOAD_POLL_MS, LOAD_POLL_MS, LOAD_IDLE_MS]);
    expect(h.scheduled()).toBe(true);
  });
  it('keeps polling every second while the voice is waiting, so Ready shows as soon as it speaks', async () => {
    const ok = [seat({ step: 'ready' })];
    const h = harness([load(ok, true, [], 'waiting'), load(ok, true, [], 'spoke')]);
    await h.step(); await h.step();
    expect(h.waits.slice(0, 2)).toEqual([LOAD_POLL_MS, LOAD_IDLE_MS]);
  });
  it('the idle poll is a named 15 s, and a seat that goes silent after loaded shows on the next idle read', async () => {
    expect(LOAD_IDLE_MS).toBe(15_000);
    const silent = seat({ step: 'silent', text: 'checked in earlier, not heard from since', forMs: 125_000 });
    const h = harness([load([seat({ step: 'ready', text: 'checked in and ready' })], true, []), load([silent], true, [])]);
    await h.step();
    expect(describeLoad(h.seen[0]!).status).toBe('ready');
    await h.step();
    expect(h.waits[0]).toBe(LOAD_IDLE_MS);
    expect(describeLoad(h.seen[1]!).status).toBe('holding');
    expect(describeLoad(h.seen[1]!).line).toBe('Held up by Data Scientist: checked in earlier, not heard from since (2 min).');
  });
  it('stop() while a read is in flight: no onState and no schedule when it lands', async () => {
    let land!: (s: BrainLoad | null) => void;
    const seen: Array<BrainLoad | null> = [];
    const waits: number[] = [];
    const stop = pollBrainLoad({
      read: () => new Promise((r) => { land = r; }),
      onState: (st) => seen.push(st),
      schedule: (_fn, ms) => { waits.push(ms); return () => undefined; },
    });
    stop();
    land(load([seat()]));
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(seen).toEqual([]);
    expect(waits).toEqual([]);
  });
  it('a failed read is reported as unknown and retried, slower', async () => {
    const h = harness([null, load([], true, [])]);
    await h.step(); await h.step();
    expect(h.seen.slice(0, 2)).toEqual([null, load([], true, [])]);
    expect(h.waits.slice(0, 2)).toEqual([LOAD_RETRY_MS, LOAD_IDLE_MS]);
  });
  it('stop() ends it', async () => {
    const h = harness([load([seat()]), load([seat()])]);
    await h.step();
    h.stop();
    expect(h.scheduled()).toBe(false);
  });
});

it('every color comes from the theme tokens: no hex, rgb or fixed palette classes in these files', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  for (const name of readdirSync(dir).filter((n) => /\.tsx?$/.test(n) && !n.includes('.test.'))) {
    const src = readFileSync(join(dir, name), 'utf8');
    expect(src, name).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|\b(?:text|bg|border)-(?:zinc|gray|red|green|amber|yellow|slate|emerald)-\d/i);
  }
});

// Phase 2: the Personas screen shows the spool-up on each card (the kit's StepProgress), from the same read.
it('the persona page and the Streamer page each show it', () => {
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  expect(read('../Personas.tsx')).toMatch(/useBrainLoadState\(/);
  expect(read('../streamer/Streamer.tsx')).toMatch(/useBrainLoad\(/);
});

it('the Holding things up paragraph is gone, and the said() helper too (review findings 6 and 7)', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url));
  expect(readdirSync(dir)).not.toContain('SpoolPanel.tsx');
  expect(readFileSync(join(dir, 'loadView.ts'), 'utf8')).not.toMatch(/\bsaid\(/);
});
