/**
 * The spoken yes, from a live session (acceptance 7).
 * After `SKILL add_to_note [streaming idea] Later streams: consider streaming War Dogs` asked first, the streamer said "I would
 * say maybe add it for like nine PM, ten AM" and the line was KEPT (`said:` in his notebook holds that sentence). It is
 * 12 words, so `saidYes` heard it whole, and `add it` anywhere in a short sentence counted as a yes. A yes phrase now
 * counts away from the front only when it ends the sentence (filler aside), and a hedge ("maybe") refuses a short one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saidYes } from './checks.js';
import { mintSpokenTurn, settledLine } from './door.js';
import { createNotebook, type Notebook } from './index.js';

const NOW = new Date('2026-11-28T17:23:00');
const log = { info: () => undefined, warn: () => undefined };
let base: string;
let nb: Notebook;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  base = await mkdtemp(join(tmpdir(), 'nakama-notyes-'));
  nb = createNotebook({ dataDir: () => base, log });
  await nb.open();
  await nb.owner.write('streaming idea', 'First-stream ideas: introduce yourself, test companion spells.\n');
});
afterEach(async () => {
  await nb.dispose();
  vi.useRealTimers();
  await rm(base, { recursive: true, force: true });
});

const ASKED = 'Okay, let\'s try this again create a I now see under my notebook I see the streaming ideas so how about we add a little section in there to maybe stream more dogs later';
const NOT_A_YES = 'I would say maybe add it for like nine PM, ten AM';

describe('a non-yes never confirms a pending write', () => {
  it.each([
    [NOT_A_YES, false],
    ['add it for like nine PM', false],
    ['maybe add it', false],
    ['save it for tomorrow morning instead', false],
    ['write it as nine PM', false],
    // Still yes: the walks' own yeses.
    ['Yes, let\'s save it', true],
    ['go ahead and add it', true],
    ['yeah go ahead', true],
    ['add it please', true],
    ['save it', true],
    ['Did you create it? I said yes', true],
  ])('%s → %s', (said, yes) => {
    expect(saidYes(said)).toBe(yes);
  });

  it('the session: "add it for like nine PM" after add_to_note asked keeps nothing', async () => {
    const r = await nb.addToNote(mintSpokenTurn(ASKED), '[streaming idea] Later streams: consider streaming War Dogs.', 'Shall I add a Later streams section suggesting War Dogs?');
    expect(r).toMatchObject({ ok: true, asked: expect.any(String) });
    expect(settledLine(mintSpokenTurn(NOT_A_YES))).toBe('not kept: no yes');
    await nb.idle();
    expect(await readFile(join(base, 'notebook', 'streaming idea.md'), 'utf8')).not.toMatch(/War Dogs/);
  });
});
