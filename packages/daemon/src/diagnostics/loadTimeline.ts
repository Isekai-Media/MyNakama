/**
 * The load timeline: every timed start and load step from the overlay, the studio, the
 * daemon and the desktop shell, validated field by field, kept as the last 20 runs per source, and logged as one line
 * each (`[load] <source> <step> <ms> ms`: names and whole milliseconds, never a path or an id). Served at
 * `GET /api/diagnostics/load`; the Settings "Load times" readout reads it.
 */
import { LOAD_STEP_SOURCES, type EvtLoadStep, type LoadStepCache, type LoadStepDetail, type LoadStepSource } from '../avatar/types.js';
import type { LoadRunView, LoadStepView, LoadTimelineSnapshot } from '@nakama/contracts/diagnostics';
export type { LoadTimelineSnapshot } from '@nakama/contracts/diagnostics';

export const MAX_RUNS_PER_SOURCE = 20;
/** A run holds at most this many steps, so one chatty or hostile renderer cannot grow the store. */
export const MAX_STEPS_PER_RUN = 64;
/** No real step lasts a day; a longer one is a broken clock, not a measurement. */
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const RUN_ID = /^[A-Za-z0-9._:-]{1,64}$/;
/** Dotted names, e.g. `model.fetch`: letters, digits and underscores only, so a path can never pass for a step. */
const STEP_NAME = /^[a-z][A-Za-z0-9_]{0,31}(\.[A-Za-z0-9_]{1,32}){0,5}$/;
const CACHE_WORDS: readonly LoadStepCache[] = ['cold', 'warm', 'unknown'];
// A syntactically valid dotted string can still contain viewer text. Only instrumentation names cross this door.
const RENDERER_STEPS = ['page.code', 'gl.context', 'socket.open', 'scene.wait', 'world.load', 'model.load', 'model.fetch', 'model.parse', 'card.fetch', 'actor.build', 'blink.atlases', 'frame.first', 'load.total'];
const KNOWN_STEPS: Record<LoadStepSource, readonly string[]> = {
  overlay: RENDERER_STEPS,
  studio: RENDERER_STEPS,
  shell: ['shell.start', 'shell.tray', 'shell.setup', 'daemon.attach', 'daemon.spawn', 'daemon.healthy', 'webview.load', 'shell.ready'],
  daemon: ['node.start', 'settings.load', 'personas.seed', 'knowledge.open', 'memory.open', 'cli.detect', 'entitlement.load', 'personas.voiceMigrate', 'keys.load', 'server.build', 'server.listen', 'profile.boot', 'ready', 'voice.pocket.load', 'voice.nemotron.load'],
};

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;

function parseDetail(raw: unknown): LoadStepDetail | null | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) return null;
  const detail: LoadStepDetail = {};
  if (raw.bytes !== undefined) {
    if (!isTime(raw.bytes) || !Number.isInteger(raw.bytes)) return null;
    detail.bytes = raw.bytes;
  }
  if (raw.cache !== undefined) {
    if (!CACHE_WORDS.includes(raw.cache as LoadStepCache)) return null;
    detail.cache = raw.cache as LoadStepCache;
  }
  return detail;
}

/** One load step from untrusted input, rebuilt field by field; null when any field is wrong or the source is not allowed. */
export function parseLoadStep(raw: unknown, allowed: readonly LoadStepSource[]): EvtLoadStep | null {
  if (!isRecord(raw) || raw.v !== 1 || raw.evt !== 'loadStep') return null;
  const { source, run, step, startEpochMs, durationMs } = raw;
  if (!allowed.includes(source as LoadStepSource)) return null;
  if (typeof run !== 'string' || !RUN_ID.test(run)) return null;
  if (typeof step !== 'string' || !STEP_NAME.test(step)) return null;
  if (!KNOWN_STEPS[source as LoadStepSource]?.includes(step)) return null;
  if (!isTime(startEpochMs) || !isTime(durationMs) || durationMs > MAX_DURATION_MS) return null;
  const detail = parseDetail(raw.detail);
  if (detail === null) return null;
  const parsed: EvtLoadStep = { v: 1, evt: 'loadStep', source: source as LoadStepSource, run, step, startEpochMs, durationMs };
  if (detail) parsed.detail = detail;
  return parsed;
}

/** The one log line for a step: names and whole milliseconds only. */
export const loadLine = (s: EvtLoadStep): string => `[load] ${s.source} ${s.step} ${Math.round(s.durationMs)} ms`;

interface LoadTimelineDeps {
  log: (line: string) => void;
  /** Told after every recorded step (the file sink saves on it). */
  onChange?: () => void;
}

interface Run { run: string; steps: LoadStepView[]; }

const emptySources = <T>(make: () => T): Record<LoadStepSource, T> =>
  Object.fromEntries(LOAD_STEP_SOURCES.map((s) => [s, make()])) as Record<LoadStepSource, T>;

function view(r: Run): LoadRunView {
  const start = Math.min(...r.steps.map((s) => s.startEpochMs));
  const end = Math.max(...r.steps.map((s) => s.startEpochMs + s.durationMs));
  const marks = r.steps.map((s) => s.detail?.cache);
  const cache = marks.includes('cold') ? 'cold' : marks.includes('warm') ? 'warm' : null;
  return { run: r.run, startEpochMs: start, totalMs: end - start, cache, steps: r.steps.map((s) => ({ ...s })) };
}

export class LoadTimeline {
  /** Oldest run first, per source. */
  private readonly runs = emptySources<Run[]>(() => []);

  constructor(private readonly deps: LoadTimelineDeps) {}

  /** A step from outside (a renderer, the shell): validated, then recorded. False when refused. */
  ingest(raw: unknown, allowed: readonly LoadStepSource[]): boolean {
    const parsed = parseLoadStep(raw, allowed);
    if (!parsed) return false;
    this.record(parsed);
    return true;
  }

  /** A step the daemon timed itself (already well formed). */
  record(s: EvtLoadStep): void {
    if (!this.add(s)) return;
    // Observability must never turn successful boot/worker work into a failure.
    try { this.deps.log(loadLine(s)); } catch { /* best effort */ }
    try { this.deps.onChange?.(); } catch { /* best effort */ }
  }

  /** Saved runs (the file sink's last snapshot), validated again and placed behind the live ones; never logged again. */
  restore(saved: unknown): void {
    if (!isRecord(saved) || !isRecord(saved.sources)) return;
    for (const source of LOAD_STEP_SOURCES) {
      const runs = saved.sources[source];
      if (!Array.isArray(runs)) continue;
      // Saved newest first; restore oldest last so each lands just behind the live runs.
      for (const r of runs) {
        if (!isRecord(r) || !Array.isArray(r.steps) || this.runs[source].some((x) => x.run === r.run)) continue;
        const steps = r.steps
          .map((s: unknown) => parseLoadStep(isRecord(s) ? { ...s, v: 1, evt: 'loadStep', source, run: r.run } : null, [source]))
          .filter((s): s is EvtLoadStep => s !== null);
        if (steps.length === 0 || this.runs[source].length >= MAX_RUNS_PER_SOURCE) continue;
        this.runs[source].unshift({ run: steps[0]!.run, steps: steps.slice(0, MAX_STEPS_PER_RUN).map(toView) });
      }
    }
  }

  snapshot(): LoadTimelineSnapshot {
    const sources = emptySources<LoadRunView[]>(() => []);
    for (const source of LOAD_STEP_SOURCES) sources[source] = this.runs[source].map(view).reverse();
    return { v: 1, sources };
  }

  private add(s: EvtLoadStep): boolean {
    const runs = this.runs[s.source];
    let run = runs.find((r) => r.run === s.run);
    if (!run) {
      run = { run: s.run, steps: [] };
      runs.push(run);
      if (runs.length > MAX_RUNS_PER_SOURCE) runs.shift();
    }
    if (run.steps.length >= MAX_STEPS_PER_RUN) return false;
    run.steps.push(toView(s));
    return true;
  }
}

function toView(s: EvtLoadStep): LoadStepView {
  const v: LoadStepView = { step: s.step, startEpochMs: s.startEpochMs, durationMs: s.durationMs };
  if (s.detail) v.detail = { ...s.detail };
  return v;
}
