/**
 * The per-seat spool-up (brain topology S3): one read of `GET /api/brain/load` as Brain, Chat and Data Scientist,
 * each at its own step, under the contract's names. The persona card and Overview's Helpers card read the same.
 */
import { expect, it } from 'vitest';
import type { BrainLoadSeat } from '../api/brainLoad.ts';
import type { LoadRead } from '../pages/brainLoad/loadView.ts';
import { spoolingUp, spoolSeats, spoolVoice } from './spool.ts';

const seat = (id: string, step: BrainLoadSeat['step']): BrainLoadSeat => ({ id, step, text: step, forMs: 1000, late: false });
const load = (seats: BrainLoadSeat[], voice: LoadRead['voice'] = 'waiting', loaded = false): LoadRead => ({ v: 1, loaded, holding: [], seats, voice });

it('always the three seats, in order, with the contract labels; the Brain waits for the voice', () => {
  const seats = spoolSeats(true, load([seat('data', 'ready')]));
  expect(seats.map((s) => [s.id, s.label])).toEqual([['brain', 'Brain'], ['chat', 'Chat'], ['data', 'Data Scientist']]);
  expect(seats.map((s) => s.waitsForVoice ?? false)).toEqual([true, false, false]);
});

it("each seat is at the daemon's step for it; a seat it has not reported is null", () => {
  const seats = spoolSeats(true, load([seat('brain', 'briefed'), seat('chat', 'starting'), seat('data', 'ready')]));
  expect(seats.map((s) => s.step)).toEqual(['briefed', 'starting', 'ready']);
  expect(spoolSeats(true, load([seat('data', 'briefed')])).map((s) => s.step)).toEqual([null, null, 'briefed']);
});

it("reads the daemon's other names for the Brain and Chat, and drops a seat that is no CLI role", () => {
  const seats = spoolSeats(true, load([seat('conversation', 'ready'), seat('main', 'briefed'), seat('analyst', 'ready')]));
  expect(seats.map((s) => s.step)).toEqual(['ready', 'briefed', null]);
});

it('a daemon with no Brain seat yet reports the Brain by its voice: ready once it spoke or will not be heard', () => {
  expect(spoolSeats(true, load([seat('data', 'ready')], 'waiting'))[0]!.step).toBeNull();
  expect(spoolSeats(true, load([seat('data', 'ready')], 'spoke', true))[0]!.step).toBe('ready');
  expect(spoolSeats(true, { ...load([seat('data', 'ready')], 'waiting', true), voiceUnheard: true })[0]!.step).toBe('ready');
});

it('off, or the load unknown: every seat null and the voice off', () => {
  expect(spoolSeats(false, load([seat('data', 'ready')])).map((s) => s.step)).toEqual([null, null, null]);
  expect(spoolSeats(true, null).map((s) => s.step)).toEqual([null, null, null]);
  expect(spoolVoice(false, load([], 'spoke'))).toBe('off');
  expect(spoolVoice(true, null)).toBe('off');
});

it('is spooling up while any of the three is not ready, or the Brain waits for the voice; never while off', () => {
  const ready = load([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'ready')], 'spoke', true);
  expect(spoolingUp(spoolSeats(true, ready), spoolVoice(true, ready))).toBe(false);
  const waiting = load([seat('brain', 'ready'), seat('chat', 'ready'), seat('data', 'ready')], 'waiting', true);
  expect(spoolingUp(spoolSeats(true, waiting), spoolVoice(true, waiting))).toBe(true);
  const coming = load([seat('brain', 'briefed'), seat('chat', 'ready'), seat('data', 'ready')]);
  expect(spoolingUp(spoolSeats(true, coming), spoolVoice(true, coming))).toBe(true);
  expect(spoolingUp(spoolSeats(false, coming), spoolVoice(false, coming))).toBe(false);
});
