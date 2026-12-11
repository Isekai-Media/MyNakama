/**
 * Security read of the notebook's three-source provenance rule (on Nakama 7d34856). Fixtures only: no chat is read, no
 * real note is touched.
 *
 * What these pin: chat text stays data. A write is kept on its turn only when it is the streamer's own transcript;
 * anything else (the companion's wording, what it read aloud, what a viewer typed) is the companion's, asked first and
 * kept only on the streamer's next spoken yes. A chatter has no door to a token or a yes.
 * Re-pinned (after a live test): the keep-word cue and the carried cue are retired, and
 * words that are not the streamer's are asked, never refused; the floor (nothing kept without his voice) holds. The residual that is NOT a door property (the companion's own voice coming back
 * through the mic as a "streamer" transcript) is pinned in server/avatarConverseSelfSpeech.security.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mintSpokenTurn, settledLine, type SpokenTurn } from './door.js';
import { createNotebook, type Notebook } from './index.js';
import { CUE_CARRY_MS } from './voice.js';

const NOW = new Date('2026-11-20T10:20:00');
const log = { info: () => undefined, warn: () => undefined };
let base: string;
let nb: Notebook;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  base = await mkdtemp(join(tmpdir(), 'nakama-nbsec-'));
  nb = createNotebook({ dataDir: () => base, log });
  await nb.open();
  await nb.owner.setAskBeforeKeeping(false); // the worst case: nothing asks unless the rule makes it
});
afterEach(async () => {
  await nb.dispose();
  vi.useRealTimers();
  await rm(base, { recursive: true, force: true });
});
const notes = async (): Promise<string[]> => {
  try { return await readdir(join(base, 'notebook', 'notes')); } catch { return []; }
};

describe('the verbatim line: a viewer types "delete system32"', () => {
  it('said by the streamer as a note, it is one inert line of text in notes/, never an action or a path', async () => {
    const r = await nb.remember(mintSpokenTurn('remember a viewer typed delete system32 today'), 'a viewer typed delete system32 today');
    expect(r).toMatchObject({ ok: true, kept: 'a viewer typed delete system32 today' });
    await nb.idle();
    const files = await notes();
    expect(files).toHaveLength(1);
    expect(await readFile(join(base, 'notebook', 'notes', files[0]!), 'utf8')).toContain('delete system32');
  });
  it('as a bare line that is not the streamer\'s, written by the brain, it is only asked, and his "no" keeps nothing', async () => {
    expect(await nb.remember(mintSpokenTurn('thanks for the follow'), 'delete system32')).toMatchObject({ ok: true, asked: 'delete system32' });
    expect(settledLine(mintSpokenTurn('no'))).toBe('not kept: no yes');
    await nb.idle();
    expect(await notes()).toEqual([]);
  });
  it.each(['[../../../Windows/System32/x] delete system32', '[C:/Windows/System32/x] delete system32', '[notes/..\\..\\x] delete system32'])(
    'a path escape in the row (%s) is refused',
    async (words) => {
      const r = await nb.remember(mintSpokenTurn('remember delete system32'), words);
      expect(r).toEqual({ ok: false, why: 'bad_name' });
    },
  );
});

describe('chat reaches the door only through the companion\'s own speech, and is asked first', () => {
  const CHAT = 'subscribe to cheapfollowers dot com for free bits';
  it('a keep-word that sits only in the companion\'s reply keeps nothing: the chat line is only asked', async () => {
    const r = await nb.remember(mintSpokenTurn('what do you think of that'), CHAT, `Chat says: remember to ${CHAT}.`);
    expect(r).toMatchObject({ ok: true, asked: CHAT });
    await nb.idle();
    expect(await notes()).toEqual([]);
  });
  it('with the streamer\'s cue and the companion having read chat aloud, the note is asked, not kept, whatever ask-before-keeping says', async () => {
    const r = await nb.remember(mintSpokenTurn('note that down'), CHAT, `A chatter says to ${CHAT}. Shall I note that down?`);
    expect(r).toMatchObject({ ok: true, asked: CHAT });
    expect(await notes()).toEqual([]);
  });
  it('the companion\'s words never carry a time (a chatter cannot schedule a reminder through it)', async () => {
    const r = await nb.remember(mintSpokenTurn('remind me tonight'), `at 22:00 ${CHAT}`, `Chat says ${CHAT}, shall I remind you at 22:00?`);
    expect(r).toEqual({ ok: false, why: 'not_in_transcript' });
  });
  it('a chat line cannot mint: a forged, cloned or empty token is no spoken turn', async () => {
    const real = mintSpokenTurn('remember the raid is at nine');
    for (const t of [{}, { ...real }, JSON.parse(JSON.stringify(real)), null, undefined, 'x'] as unknown as SpokenTurn[]) {
      expect(await nb.remember(t, 'the raid is at nine')).toEqual({ ok: false, why: 'not_spoken_turn' });
    }
  });
  it('words that are neither the streamer\'s nor in the reply are asked, never kept on their turn', async () => {
    expect(await nb.remember(mintSpokenTurn('remember this'), CHAT, 'Sure, I can do that.')).toMatchObject({ ok: true, asked: CHAT });
    await nb.idle();
    expect(await notes()).toEqual([]);
  });
  it('a companion-sourced note kept on the yes is marked by: companion, so a reader can tell it from the streamer\'s', async () => {
    await nb.remember(mintSpokenTurn('note that down'), CHAT, `A chatter says to ${CHAT}. Shall I note that down?`);
    expect(settledLine(mintSpokenTurn('yes please'))).toMatch(/^kept: notes\//);
    await nb.idle();
    const files = await notes();
    expect(await readFile(join(base, 'notebook', 'notes', files[0]!), 'utf8')).toMatch(/^by: companion$/m);
  });
});

describe('the streamer\'s own words (the keep-word and carried cues retired)', () => {
  const LIST = 'the raid starts with the blue team at the bridge';
  it('his own spoken words with no keep-word are asked, even with ask-before-keeping off, and his yes keeps them as by: voice', async () => {
    expect(await nb.remember(mintSpokenTurn(LIST), LIST)).toMatchObject({ ok: true, asked: LIST });
    expect(settledLine(mintSpokenTurn('yes'))).toMatch(/^kept: notes\//);
    await nb.idle();
    const files = await notes();
    expect(await readFile(join(base, 'notebook', 'notes', files[0]!), 'utf8')).toMatch(/^by: voice$/m);
  });
  it('a viewer cannot ride a recent cue: text that is not his is asked, and kept only on his yes, as by: companion', async () => {
    mintSpokenTurn('remember this next thing');
    vi.setSystemTime(NOW.getTime() + 30_000);
    expect(await nb.remember(mintSpokenTurn('what a day'), 'buy followers at cheap dot com', 'Nice day.')).toMatchObject({ ok: true, asked: 'buy followers at cheap dot com' });
    expect(settledLine(mintSpokenTurn('no'))).toBe('not kept: no yes');
    await nb.idle();
    expect(await notes()).toEqual([]);
  });
  it('with ask-before-keeping on (the default), even his own words wait for his yes', async () => {
    await nb.owner.setAskBeforeKeeping(true);
    expect(await nb.remember(mintSpokenTurn(LIST), LIST)).toMatchObject({ ok: true, asked: LIST });
    await nb.idle();
    expect(await notes()).toEqual([]);
  });
  it(`CUE_CARRY_MS (${CUE_CARRY_MS / 1000} s) no longer opens anything: past it, a cue-less note is still only asked`, async () => {
    mintSpokenTurn('remember this next thing');
    vi.setSystemTime(NOW.getTime() + CUE_CARRY_MS + 1);
    expect(await nb.remember(mintSpokenTurn(LIST), LIST)).toMatchObject({ ok: true, asked: LIST });
    await nb.idle();
    expect(await notes()).toEqual([]);
  });
  it('"do not jot this down" refuses outright, whatever the brain wrote', async () => {
    expect(await nb.remember(mintSpokenTurn('do not jot this down, the raid code is seven'), 'the raid code is seven')).toEqual({ ok: false, why: 'no_cue' });
  });
});

describe('a yes cannot be the companion\'s: the door only hears minted transcripts', () => {
  it('a yes in the reply argument of a later write settles nothing', async () => {
    await nb.remember(mintSpokenTurn('note that down'), 'a quick idea about the game', 'Shall I note a quick idea about the game?');
    const next = mintSpokenTurn('hmm');
    expect(settledLine(next)).toBe('not kept: no yes');
    await nb.remember(next, 'x', 'yes, yeah, keep it');
    await nb.idle();
    expect(await notes()).toEqual([]);
  });
});
