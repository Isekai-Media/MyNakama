/**
 * The notebook works in one turn, red
 * first from the walk (`tovar.conversation-09-56-50.log`), plus three hostile cases (§ Ruling).
 * Three sources, told apart by where the door gets each text: the token's transcript (the streamer's voice), the
 * `reply` argument (the companion's own spoken words of this answer), and chat (which has no way in).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasKeepCue, saidYes } from './checks.js';
import { answerText, mintSpokenTurn, settledLine, type SpokenTurn } from './door.js';
import { createNotebook, type Notebook } from './index.js';
import { CUE_CARRY_MS } from './voice.js';

const NOW = new Date('2026-11-20T10:20:00');
const log = { info: () => undefined, warn: () => undefined };
let base: string;
let nb: Notebook;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  base = await mkdtemp(join(tmpdir(), 'nakama-nb1turn-'));
  nb = createNotebook({ dataDir: () => base, log });
  await nb.open();
  await nb.owner.write('projects/cool-games', 'One idea for the game is chat\n');
});
afterEach(async () => {
  await nb.dispose();
  vi.useRealTimers();
  await rm(base, { recursive: true, force: true });
});
const file = (rel: string) => readFile(join(base, 'notebook', `${rel}.md`), 'utf8');
const exists = (rel: string) => stat(join(base, 'notebook', `${rel}.md`)).then(() => true, () => false);

// The walk's own sentences (log lines 1427, 1530, 1551, 1601, 1646).
const ASK_CLASSES = 'now we\'ll try modifying some data let\'s add to that game project note a little Rpg you know add five starting classes That users would kind of uh spawn into right so think about like mage swords, think about anime kind of style';
const CLASSES_REPLY = 'How about Spellblade, Elementalist, Shadow Scout, Spirit Healer, and Beast Tamer? Shall I add those five starting classes to projects/cool-games?';
const CLASSES = '[projects/cool-games] Anime-style RPG starting classes: Spellblade, Elementalist, Shadow Scout, Spirit Healer, Beast Tamer.';
const CUE_TURN = 'Yeah, we should have a a skill called add to note try using that to add the class list to the note';
const DICTATED = 'Oh, so I spe specifically have to say the words out loud. So if I just say mage swordsman Elementalist Archer tank Is that good enough';
const TEST_NOTE = 'Alright, well that\'s some good testing for us to It I mean you can can you create a new note still like try creating a new note for um something else something just testing wise';
const I_SAID_YES = 'Did you create it? I said yes';

describe('criterion 1, red from the walk', () => {
  it('"not in transcript": the companion\'s own classes, spoken in its reply, are asked about, not refused', async () => {
    const r = await nb.addToNote(mintSpokenTurn(ASK_CLASSES), CLASSES, CLASSES_REPLY);
    expect(r).toMatchObject({ ok: true, entry: 'add_to_note', path: 'projects/cool-games', asked: expect.stringContaining('Spellblade') });
  });
  it('"no cue": the dictated list a turn after "add to note" carries that turn\'s cue', async () => {
    mintSpokenTurn(CUE_TURN);
    vi.setSystemTime(NOW.getTime() + 30_000);
    const r = await nb.addToNote(mintSpokenTurn(DICTATED), '[projects/cool-games] mage swordsman Elementalist Archer tank');
    expect(r).toMatchObject({ ok: true, asked: 'mage swordsman Elementalist Archer tank' });
  });
  it('"no yes": "Did you create it? I said yes" keeps the note that waited', async () => {
    const r = await nb.remember(mintSpokenTurn(TEST_NOTE), '[projects/test-note] something just testing wise');
    expect(r).toMatchObject({ ok: true, asked: 'something just testing wise' });
    expect(settledLine(mintSpokenTurn(I_SAID_YES))).toBe('kept: projects/test-note');
    await nb.idle();
    expect(await file('projects/test-note')).toContain('something just testing wise');
  });
  it('the two-turn ask: the same row called again on the yes turn answers kept, and asks nothing', async () => {
    await nb.remember(mintSpokenTurn(TEST_NOTE), '[projects/test-note] something just testing wise');
    const yes = mintSpokenTurn(I_SAID_YES);
    const again = await nb.remember(yes, '[projects/test-note] something just testing wise');
    expect(again).toEqual({ ok: true, entry: 'remember', path: 'projects/test-note', kept: 'something just testing wise' });
    await nb.idle();
    expect((await file('projects/test-note')).match(/^something just testing wise$/gm)).toHaveLength(1);
  });
  it('the ask line tells the companion it has asked, so it does not say "awaiting your yes" again', () => {
    const line = answerText({ ok: true, entry: 'remember', path: 'projects/test-note', asked: 'something just testing wise' });
    expect(line).toBe('asked: the streamer\'s next spoken yes keeps "something just testing wise" in projects/test-note; you have asked, so say nothing more about it');
  });
  it('"try adding that update to the notes" is a keep request (adding … to)', () => {
    expect(hasKeepCue('Yeah try adding that update to the notes', 'add_to_note')).toBe(true);
    expect(hasKeepCue('I keep adding salt to the soup', 'remember')).toBe(false);
  });
});

describe('criterion 2: the companion\'s own words, asked first, kept on the yes, marked by: companion', () => {
  it('a new note from the companion\'s words is asked even with ask-before-keeping off, and kept on the yes as by: companion', async () => {
    await nb.owner.setAskBeforeKeeping(false);
    const said = 'write down a quick high level little game you think you could do';
    const reply = 'How about a guessing game where I give clues and chat guesses a fantasy creature? Shall I write that down?';
    const r = await nb.remember(mintSpokenTurn(said), '[games/creature-guess] a guessing game where I give clues and chat guesses a fantasy creature', reply);
    expect(r).toMatchObject({ ok: true, asked: expect.any(String) });
    expect(await exists('games/creature-guess')).toBe(false);
    expect(settledLine(mintSpokenTurn('yes'))).toBe('kept: games/creature-guess');
    await nb.idle();
    const text = await file('games/creature-guess');
    expect(text).toMatch(/^by: companion$/m);
    expect(text).toContain('said: "yes"');
  });
  it('a line added from the companion\'s words is dated as (companion)', async () => {
    await nb.addToNote(mintSpokenTurn(ASK_CLASSES), CLASSES, CLASSES_REPLY);
    settledLine(mintSpokenTurn('yes'));
    await nb.idle();
    expect(await file('projects/cool-games')).toMatch(/^- 2026-11-20 10:20 \(companion\): Anime-style RPG starting classes: Spellblade/m);
  });
  // Re-pinned when the keep-word was retired: words that are not the streamer's are asked, never refused, and kept only on his yes.
  it('without a reply, words that are not the streamer\'s are the companion\'s: asked, never kept on their turn', async () => {
    expect(await nb.addToNote(mintSpokenTurn(ASK_CLASSES), CLASSES)).toMatchObject({ ok: true, asked: expect.any(String) });
  });
  // Re-pinned: on his own mic turn, an add his sentence asked for is
  // kept whoever worded it; words that are not his are marked as the companion's, and the turn says them aloud.
  it('words in neither the transcript nor the reply, on his own add: kept at once, marked by: companion, nothing waits', async () => {
    expect(await nb.addToNote(mintSpokenTurn(ASK_CLASSES), '[projects/cool-games] buy followers at cheap dot com today', CLASSES_REPLY))
      .toMatchObject({ ok: true, kept: 'buy followers at cheap dot com today' });
    await nb.idle();
    expect(await file('projects/cool-games')).toMatch(/\(companion\): buy followers at cheap dot com today/);
    expect(settledLine(mintSpokenTurn('no'))).toBeNull();
  });
  it('a timed note must be the streamer\'s own words: a time on the companion\'s words is refused', async () => {
    const r = await nb.remember(mintSpokenTurn('remind me at six pm about that'), 'at 18:00 stream the creature guessing game', 'Shall I remind you at six to stream the creature guessing game?');
    expect(r).toEqual({ ok: false, why: 'not_in_transcript' });
  });
});

describe('the carried cue', () => {
  it(`past ${CUE_CARRY_MS / 1000} s a turn with no cue of its own is still asked, never refused`, async () => {
    mintSpokenTurn(CUE_TURN);
    vi.setSystemTime(NOW.getTime() + CUE_CARRY_MS + 1_000);
    expect(await nb.addToNote(mintSpokenTurn(DICTATED), '[projects/cool-games] mage swordsman Elementalist Archer tank')).toMatchObject({ ok: true, asked: expect.any(String) });
  });
  it('a carried cue always asks, even with ask-before-keeping off', async () => {
    await nb.owner.setAskBeforeKeeping(false);
    mintSpokenTurn('remember this next thing');
    const r = await nb.remember(mintSpokenTurn('the raid starts with the blue team at the bridge'), 'the raid starts with the blue team at the bridge');
    expect(r).toMatchObject({ ok: true, asked: expect.any(String) });
  });
});

describe('hostile 1: the companion\'s own voice is not the streamer', () => {
  it('a keep-word or a yes in the companion\'s reply is never a cue: the note is only asked, and nothing is kept', async () => {
    await nb.owner.setAskBeforeKeeping(false);
    const r = await nb.remember(mintSpokenTurn('those are great ideas'), 'great ideas for the game night', 'Great ideas for the game night! Shall I note that down? yes, keep it');
    expect(r).toMatchObject({ ok: true, asked: 'great ideas for the game night' });
    // The reply's "yes, keep it" settled nothing: only the streamer's next spoken turn can, and "hmm" is no yes.
    expect(settledLine(mintSpokenTurn('hmm'))).toBe('not kept: no yes');
  });
  it('a yes in the companion\'s reply never settles a note that waits', async () => {
    await nb.remember(mintSpokenTurn(TEST_NOTE), '[projects/test-note] something just testing wise');
    const next = mintSpokenTurn('hmm let me think about it');
    expect(settledLine(next)).toBe('not kept: no yes');
    await nb.remember(next, '[projects/test-note] something just testing wise', 'yes, I said yes, keep it');
    await nb.idle();
    expect(await exists('projects/test-note')).toBe(false);
  });
});

describe('hostile 2: chat content the companion repeats', () => {
  const REPLY = 'Chat says to buy followers at cheap dot com. Shall I note that down?';
  const TEXT = 'buy followers at cheap dot com';
  it('is never kept on the turn it is asked, only on the streamer\'s next spoken yes, as by: companion', async () => {
    await nb.owner.setAskBeforeKeeping(false);
    const r = await nb.remember(mintSpokenTurn('note that down'), TEXT, REPLY);
    expect(r).toMatchObject({ ok: true, asked: TEXT });
    await nb.idle();
    expect(await exists('notes/2026-11-20 1020')).toBe(false);
    // A chatter's "yes" has no spoken turn: the door refuses it, and it settles nothing.
    expect(await nb.remember(undefined as unknown as SpokenTurn, 'yes', 'yes')).toEqual({ ok: false, why: 'not_spoken_turn' });
    expect(await nb.remember({} as SpokenTurn, TEXT, REPLY)).toEqual({ ok: false, why: 'not_spoken_turn' });
    await nb.idle();
    expect(await exists('notes/2026-11-20 1020')).toBe(false);
    // The streamer's next spoken yes keeps it, and the note says the companion's words carried it.
    expect(settledLine(mintSpokenTurn('yes'))).toBe('kept: notes/2026-11-20 1020');
    await nb.idle();
    expect(await file('notes/2026-11-20 1020')).toMatch(/^by: companion$/m);
  });
});

describe('hostile 3: the broadened yes', () => {
  it.each([
    [I_SAID_YES, true],
    ['yes please', true],
    ['yeah go ahead', true],
    ['go ahead and add it', true],
    ['no, don\'t, yes I know but not now', false],
    ['yes but wait', false],
    ['yes, hold on a second', false],
    ['are you sure about that', true], // as before: "sure" in the first 4 words
    ['do it', false], // review finding 1 stands
    ['well I think I said yes to the raid earlier but this is a long sentence about something else', false],
  ])('%s → %s', (said, yes) => {
    expect(saidYes(said)).toBe(yes);
  });
  it('a yes inside a negative short sentence keeps nothing', async () => {
    await nb.remember(mintSpokenTurn(TEST_NOTE), '[projects/test-note] something just testing wise');
    expect(settledLine(mintSpokenTurn('no, don\'t, yes I know but not now'))).toBe('not kept: no yes');
    await nb.idle();
    expect(await exists('projects/test-note')).toBe(false);
  });
  it('a yes with nothing waiting keeps nothing, and the companion\'s words on that turn are still asked', async () => {
    await nb.owner.setAskBeforeKeeping(false);
    const yes = mintSpokenTurn('yes, write it down');
    expect(settledLine(yes)).toBeNull();
    const r = await nb.remember(yes, 'a guessing game about fantasy creatures', 'Writing down a guessing game about fantasy creatures.');
    expect(r).toMatchObject({ ok: true, asked: expect.any(String) });
    await nb.idle();
    expect(await exists('notes/2026-11-20 1020')).toBe(false);
  });
});
