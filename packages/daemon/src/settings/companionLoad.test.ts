/**
 * Which companion last loaded, and which one's last load failed: its own file beside
 * settings.json, read leniently, written by the studio's reports only. A start whose companion last failed opens on the
 * last one that loaded, or the dragon when none ever did; the saved pick is never touched by any of it.
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { COMPANION_LOAD_FILE, CompanionLoadFile, NO_LOADS, readCompanionLoad, reportLoad, startFallback, wayBackFrom } from './companionLoad.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-companion-load-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

it('reads a record leniently: anything unreadable is no record, a bad id is dropped', () => {
  expect(readCompanionLoad(undefined)).toEqual(NO_LOADS);
  expect(readCompanionLoad('fox')).toEqual(NO_LOADS);
  expect(readCompanionLoad({ lastGood: 'dragon', failed: 'fox' })).toEqual({ lastGood: 'dragon', failed: 'fox' });
  expect(readCompanionLoad({ lastGood: '../x', failed: 7 })).toEqual(NO_LOADS);
});

it('a load that finished is the last good one and clears its own failure; a failed load is marked and is no longer good', () => {
  const failedFox = reportLoad(reportLoad(NO_LOADS, 'dragon', true), 'fox', false);
  expect(failedFox).toEqual({ lastGood: 'dragon', failed: 'fox' });
  expect(reportLoad(failedFox, 'fox', true)).toEqual({ lastGood: 'fox', failed: null });
  expect(reportLoad(failedFox, 'dragon', true)).toEqual({ lastGood: 'dragon', failed: 'fox' });
  expect(reportLoad({ lastGood: 'fox', failed: null }, 'fox', false)).toEqual({ lastGood: null, failed: 'fox' });
});

it('a start on a companion whose last load failed opens on the last good one, else the dragon, else any other', () => {
  const installed = ['fox', 'dragon', 'otter'];
  expect(startFallback('fox', { lastGood: 'otter', failed: 'fox' }, installed, ['dragon'])).toBe('otter');
  expect(startFallback('fox', { lastGood: null, failed: 'fox' }, installed, ['dragon'])).toBe('dragon');
  expect(startFallback('fox', { lastGood: 'gone', failed: 'fox' }, installed, ['dragon'])).toBe('dragon');
  expect(startFallback('dragon', { lastGood: null, failed: 'dragon' }, installed, ['dragon'])).toBe('fox');
  // Nothing failed, or another companion failed: the start keeps its companion.
  expect(startFallback('fox', NO_LOADS, installed, ['dragon'])).toBeNull();
  expect(startFallback('fox', { lastGood: 'fox', failed: 'otter' }, installed, ['dragon'])).toBeNull();
  // The only companion installed failed: there is nothing else to open on.
  expect(startFallback('fox', { lastGood: null, failed: 'fox' }, ['fox'], ['dragon'])).toBeNull();
  // A record written under an old id is read through the one id map.
  expect(startFallback('fox', { lastGood: null, failed: 'darkfox' }, installed, ['dragon'])).toBe('dragon');
});

it('the way back from the companion in use: the last good one, else the dragon, else another; never itself', () => {
  const installed = ['fox', 'dragon', 'otter'];
  expect(wayBackFrom('fox', { lastGood: 'otter', failed: 'fox' }, installed, ['dragon'])).toBe('otter');
  expect(wayBackFrom('fox', NO_LOADS, installed, ['dragon'])).toBe('dragon');
  expect(wayBackFrom('dragon', { lastGood: 'dragon', failed: null }, installed, ['dragon'])).toBe('fox');
  expect(wayBackFrom('fox', NO_LOADS, ['fox'], ['dragon'])).toBeNull();
});

it('the file is its own, beside settings.json, and a report writes it; a missing or broken file is no record', async () => {
  expect((await CompanionLoadFile.open(dir)).get()).toEqual(NO_LOADS);
  await writeFile(join(dir, COMPANION_LOAD_FILE), '{ not json', 'utf8');
  const file = await CompanionLoadFile.open(dir);
  expect(file.get()).toEqual(NO_LOADS);
  await file.report('dragon', true);
  await file.report('fox', false);
  expect(JSON.parse(await readFile(join(dir, COMPANION_LOAD_FILE), 'utf8'))).toEqual({ lastGood: 'dragon', failed: 'fox' });
  expect((await CompanionLoadFile.open(dir)).get()).toEqual({ lastGood: 'dragon', failed: 'fox' });
});

it('with no data dir the record is kept in memory: reports still count, and no file is written anywhere (round 3)', async () => {
  for (const missing of [undefined, null, '']) {
    const file = await CompanionLoadFile.open(missing);
    expect(file.get()).toEqual(NO_LOADS);
    expect(await file.report('dragon', true)).toEqual({ lastGood: 'dragon', failed: null });
    expect(await file.report('fox', false)).toEqual({ lastGood: 'dragon', failed: 'fox' });
    expect(file.get()).toEqual({ lastGood: 'dragon', failed: 'fox' });
  }
  expect(existsSync(join(process.cwd(), COMPANION_LOAD_FILE))).toBe(false);
});

