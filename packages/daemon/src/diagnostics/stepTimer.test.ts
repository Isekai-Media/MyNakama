/** The daemon's step timer and the timeline's file sink. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runId, stepTimer } from './stepTimer.js';
import { LoadTimeline } from './loadTimeline.js';
import { loadTimelinePath, readSavedTimeline, timelineSaver } from './loadTimelineFile.js';
import type { EvtLoadStep } from '../avatar/types.js';

let clock = 0;
const now = () => clock;

it('times a step from its start to its end and returns its value', async () => {
  const got: EvtLoadStep[] = [];
  const t = stepTimer((s) => got.push(s), 'daemon', 'daemon-x', now);
  clock = 1000;
  const v = await t.time('settings.load', async () => { clock = 1042; return 'ok'; });
  expect(v).toBe('ok');
  expect(got).toEqual([{ v: 1, evt: 'loadStep', source: 'daemon', run: 'daemon-x', step: 'settings.load', startEpochMs: 1000, durationMs: 42 }]);
});

it('records nothing for a step that throws, and lets the error through', async () => {
  const got: EvtLoadStep[] = [];
  const t = stepTimer((s) => got.push(s), 'daemon', 'r', now);
  await expect(t.time('memory.open', () => { throw new Error('disk'); })).rejects.toThrow('disk');
  expect(got).toEqual([]);
});

it('records a step that began elsewhere, never with a negative duration', () => {
  const got: EvtLoadStep[] = [];
  const t = stepTimer((s) => got.push(s), 'daemon', 'r', now);
  clock = 500;
  t.since('node.start', 200);
  t.since('clock.skew', 900);
  expect(got.map((s) => s.durationMs)).toEqual([300, 0]);
});

it('names a run by its source and start time only', () => {
  expect(runId('daemon', 1_762_000_000_000)).toBe(`daemon-${(1_762_000_000_000).toString(36)}`);
});

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-load-')); });
afterEach(async () => { vi.useRealTimers(); await rm(dir, { recursive: true, force: true }); });

it('saves the snapshot once the burst settles, and a fresh timeline restores it', async () => {
  vi.useFakeTimers();
  const path = loadTimelinePath(dir);
  const t = new LoadTimeline({ log: () => {} });
  const saver = timelineSaver(path, () => t.snapshot(), () => {}, 1000);
  t.record({ v: 1, evt: 'loadStep', source: 'shell', run: 'shell-a', step: 'daemon.healthy', startEpochMs: 1, durationMs: 900 });
  saver.schedule();
  saver.schedule();
  await saver.flush();
  const next = new LoadTimeline({ log: () => {} });
  next.restore(await readSavedTimeline(path));
  expect(next.snapshot().sources.shell[0]).toMatchObject({ run: 'shell-a', totalMs: 900 });
  expect(JSON.parse(await readFile(path, 'utf8')).v).toBe(1);
});

it('reads a missing or broken file as no history', async () => {
  expect(await readSavedTimeline(join(dir, 'none.json'))).toBeNull();
  await mkdir(join(dir, 'diagnostics'));
  await writeFile(loadTimelinePath(dir), '{broken');
  expect(await readSavedTimeline(loadTimelinePath(dir))).toBeNull();
});

it('reports a save that fails instead of throwing', async () => {
  const errors: unknown[] = [];
  await writeFile(join(dir, 'blocker'), 'a file where the folder should be');
  const saver = timelineSaver(join(dir, 'blocker', 'load-timeline.json'), () => new LoadTimeline({ log: () => {} }).snapshot(), (e) => errors.push(e), 1);
  saver.schedule();
  await saver.flush();
  expect(errors).toHaveLength(1);
});
