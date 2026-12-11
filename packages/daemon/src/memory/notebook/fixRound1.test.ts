/** The notebook review's findings 1, 2, 3, 5 and 6, each pinned red first. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmod, link, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasTimeCue, saidYes } from './checks.js';
import { answerText, endSpokenTurn, mintSpokenTurn, settledLine, type SpokenTurn } from './door.js';
import { createNotebook, type Notebook, type ReminderReport } from './index.js';

const NOW = new Date('2026-11-14T18:03:00');
const log = { info: () => undefined, warn: () => undefined };
const SAID = 'remember that I really like the water temple in zelda';
const TEXT = 'really likes the water temple in zelda';
let base: string;
let nb: Notebook;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  base = await mkdtemp(join(tmpdir(), 'nakama-nbfix1-'));
  nb = createNotebook({ dataDir: () => base, log });
  await nb.open();
});
afterEach(async () => {
  await nb.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await rm(base, { recursive: true, force: true });
});
const exists = (rel: string) => stat(join(base, 'notebook', rel)).then(() => true, () => false);

describe('finding 1: "no" never keeps the note', () => {
  it.each([
    ['No, don\'t keep it', false],
    ['I\'m not sure', false],
    ['don\'t do it', false],
    ['do it', false],
    ['nope', false],
    ['yeah no, cancel that', false],
    ['yes keep it', true],
    ['sure, keep it', true],
    ['keep it', true],
  ])('%s → %s', (said, yes) => {
    expect(saidYes(said)).toBe(yes);
  });
  it('a "No, don\'t keep it" turn drops the waiting keep', async () => {
    await nb.remember(mintSpokenTurn(SAID), TEXT);
    expect(settledLine(mintSpokenTurn('No, don\'t keep it'))).toBe('not kept: no yes');
    await nb.idle();
    expect(await exists('notes/2026-11-14 1803.md')).toBe(false);
  });
  it('the ask names the note it would keep', async () => {
    const r = await nb.remember(mintSpokenTurn(SAID), TEXT);
    expect(answerText(r)).toBe(`asked: the streamer's next spoken yes keeps ${JSON.stringify(TEXT)} in notes/2026-11-14 1803; you have asked, so say nothing more about it`);
  });
});

describe('finding 2: the ask says when, and the hour must be the streamer\'s', () => {
  it('hasTimeCue needs a time word or the hour given, not any digit', () => {
    expect(hasTimeCue('remember my 3 cats', '18:00')).toBe(false);
    expect(hasTimeCue('remember at six pm to feed the cats', '18:00')).toBe(true);
    expect(hasTimeCue('remember at 18 to feed the cats', '18:00')).toBe(true);
    expect(hasTimeCue('remember at 6 to feed the cats', '18:00')).toBe(true);
    expect(hasTimeCue('remember at 7 to feed the cats', '18:00')).toBe(false);
    expect(hasTimeCue('remember tomorrow to feed the cats', '2026-11-15 09:30')).toBe(true);
  });
  it('"remember my 3 cats" with at 18:00 asks no time and keeps none', async () => {
    await nb.owner.setAskBeforeKeeping(false);
    const r = await nb.remember(mintSpokenTurn('remember my 3 cats are called tom ben and sue'), 'at 18:00 my cats are called tom ben and sue');
    expect(r).toEqual({ ok: false, why: 'no_time_cue' });
  });
  it('the asked and kept lines carry the time', () => {
    expect(answerText({ ok: true, entry: 'remember', path: 'reminders/x', asked: 'pizza', remind: '2026-11-14T18:00:00-08:00' }))
      .toBe(`asked: the streamer's next spoken yes keeps "pizza" in reminders/x at 18:00 on 2026-11-14; you have asked, so say nothing more about it`);
    expect(answerText({ ok: true, entry: 'remember', path: 'reminders/x', kept: 'pizza', remind: '2026-11-14T18:00:00-08:00' }))
      .toBe('kept: reminders/x at 18:00 on 2026-11-14');
  });
});

describe('finding 3: the block needs the spoken turn', () => {
  it('a mention turn (no token) gets an empty block; a spoken turn gets the fence', async () => {
    await nb.owner.write('games/zelda', 'likes the water temple');
    await nb.owner.setActive('games/zelda');
    expect(nb.block(undefined as unknown as SpokenTurn)).toBe('');
    expect(nb.block({} as SpokenTurn)).toBe('');
    const ended = mintSpokenTurn(SAID); endSpokenTurn(ended);
    expect(nb.block(ended)).toBe('');
    const turn = mintSpokenTurn(SAID);
    expect(nb.block(turn)).toMatch(/^<companion_notebook>\n/);
    expect(nb.block(turn)).toContain('likes the water temple');
  });
});

describe('finding 5: the keeper after a late stop, and after a failed mark', () => {
  it('a stop before open has finished arms no timer', async () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    const late = createNotebook({ dataDir: () => join(base, 'late'), log });
    late.keeper.start({ post: async () => 'answered' as const });
    late.keeper.stop();
    await late.open();
    await late.idle();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(spy).not.toHaveBeenCalled();
    await late.dispose();
  });
  it('a reminder whose mark fails is not brought up again every 5 minutes', async () => {
    const posted: ReminderReport[] = [];
    nb.keeper.start({ post: async (r) => { posted.push(r); return 'answered'; } });
    await nb.idle();
    const said = 'remember at seven pm to take the pizza out of the oven';
    const r = await nb.remember(mintSpokenTurn(said), 'at 19:00 [pizza] take the pizza out of the oven');
    expect(r).toMatchObject({ ok: true, asked: expect.any(String) });
    expect(settledLine(mintSpokenTurn('yes'))).toMatch(/^kept: pizza/);
    await nb.idle();
    await chmod(join(base, 'notebook', 'pizza.md'), 0o444); // the mark's rename over it fails
    vi.setSystemTime(NOW.getTime() + 57 * 60_000); await nb.keeper.tick();
    vi.setSystemTime(NOW.getTime() + 63 * 60_000); await nb.keeper.tick();
    vi.setSystemTime(NOW.getTime() + 69 * 60_000); await nb.keeper.tick();
    expect(posted).toHaveLength(1);
    await chmod(join(base, 'notebook', 'pizza.md'), 0o644);
  });
});

describe('finding 6: the state file\'s draft never follows a link', () => {
  it('a hard link planted at the old draft name is left alone', async () => {
    await writeFile(join(base, 'outside.json'), 'outside');
    await link(join(base, 'outside.json'), join(base, 'notebook', '.notebook.json.draft'));
    await nb.owner.setAskBeforeKeeping(false);
    expect(await readFile(join(base, 'outside.json'), 'utf8')).toBe('outside');
    expect(nb.owner.askBeforeKeeping()).toBe(false);
  });
});
