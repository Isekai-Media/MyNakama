/** The door (§ D2, § D3, § D4, § D9 "Writes", "Reads", "Caps", "Tokens"). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { link, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { endSpokenTurn, mintSpokenTurn, settledLine, type SpokenTurn } from './door.js';
import { createNotebook, type Notebook } from './index.js';

const NOW = new Date('2026-11-14T18:03:00');
const log = { info: () => undefined, warn: () => undefined };
let base: string;
let nb: Notebook;
let names: string[];

async function make(ask: boolean): Promise<Notebook> {
  const n = createNotebook({ dataDir: () => base, log, knownNames: () => names });
  await n.open();
  await n.owner.setAskBeforeKeeping(ask);
  return n;
}
const root = () => join(base, 'notebook');
const exists = (p: string) => stat(p).then(() => true, () => false);
const SAID = 'remember that I really like the water temple in zelda';
const TEXT = 'really likes the water temple in zelda';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  base = await mkdtemp(join(tmpdir(), 'nakama-nbdoor-'));
  names = [];
});
afterEach(async () => {
  // The clock first: a test that timed out must not leave Date mocked for the next beforeEach (part 3 captured that knock-on).
  vi.useRealTimers();
  await nb?.dispose();
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); // Windows ENOTEMPTY under load: retried
});

describe('the token (D3.1, D8.2, D8.3)', () => {
  beforeEach(async () => { nb = await make(false); });
  it('no token (a mention, an event, a reminder turn) is not_spoken_turn for all four entries', async () => {
    const none = undefined as unknown as SpokenTurn;
    for (const r of [nb.remember(none, TEXT), nb.addToNote(none, `[a] ${TEXT}`), nb.readNote(none, 'a'), nb.listNotes(none, '')]) {
      expect(await r).toEqual({ ok: false, why: 'not_spoken_turn' });
    }
  });
  it('a {} cast, a clone and a JSON round trip are not tokens', async () => {
    const turn = mintSpokenTurn(SAID);
    for (const fake of [{} as SpokenTurn, { ...turn } as SpokenTurn, JSON.parse(JSON.stringify(turn)) as SpokenTurn]) {
      expect(await nb.listNotes(fake, '')).toEqual({ ok: false, why: 'not_spoken_turn' });
    }
    expect(Object.isFrozen(turn)).toBe(true);
    endSpokenTurn(turn);
  });
  it('an ended token and an expired one (over 120 s) are dead', async () => {
    const ended = mintSpokenTurn(SAID);
    endSpokenTurn(ended);
    expect(await nb.listNotes(ended, '')).toEqual({ ok: false, why: 'not_spoken_turn' });
    const old = mintSpokenTurn(SAID);
    vi.setSystemTime(NOW.getTime() + 121_000);
    expect(await nb.listNotes(old, '')).toEqual({ ok: false, why: 'not_spoken_turn' });
  });
});

describe('writes (D3.3 to D3.7)', () => {
  beforeEach(async () => { nb = await make(false); });
  it('a spoken-turn remember with the cue is kept under its stamp, with said:', async () => {
    const turn = mintSpokenTurn(SAID);
    const r = await nb.remember(turn, TEXT);
    expect(r).toMatchObject({ ok: true, entry: 'remember', path: 'notes/2026-11-14 1803', kept: TEXT });
    const file = await readFile(join(root(), 'notes', '2026-11-14 1803.md'), 'utf8');
    expect(file).toMatch(/^---\ntype: notebook-note\n/);
    expect(file).toContain('by: voice');
    expect(file).toContain(TEXT);
    expect(file).toContain(`said: ${JSON.stringify(SAID)}`);
    endSpokenTurn(turn);
  });
  it('a second note in the same minute gets " 2"', async () => {
    const a = mintSpokenTurn(SAID); await nb.remember(a, TEXT); endSpokenTurn(a);
    const b = mintSpokenTurn(SAID);
    expect(await nb.remember(b, TEXT)).toMatchObject({ ok: true, path: 'notes/2026-11-14 1803 2' });
  });
  it('a second write in a turn is turn_spent', async () => {
    const turn = mintSpokenTurn(SAID);
    await nb.remember(turn, TEXT);
    expect(await nb.remember(turn, TEXT)).toEqual({ ok: false, why: 'turn_spent' });
  });
  // The keep-word cue no longer refuses (the test): without one, the note is asked first.
  it('no keep-word in the streamer\'s words: asked first, and his yes keeps it as by: voice', async () => {
    const turn = mintSpokenTurn('I really like the water temple in zelda');
    expect(await nb.remember(turn, TEXT)).toMatchObject({ ok: true, asked: TEXT });
    expect(settledLine(mintSpokenTurn('yes please'))).toBe('kept: notes/2026-11-14 1803');
    await nb.idle();
    expect(await readFile(join(root(), 'notes', '2026-11-14 1803.md'), 'utf8')).toContain('by: voice');
  });
  it('"keep" alone is no cue, so it asks; "keep that" is, so it keeps', async () => {
    expect(await nb.remember(mintSpokenTurn('keep going, I really like the water temple in zelda'), TEXT)).toMatchObject({ ok: true, asked: TEXT });
    expect(await nb.remember(mintSpokenTurn('keep that, I really like the water temple in zelda'), TEXT)).toMatchObject({ ok: true, kept: TEXT });
  });
  it('a negated keep word still refuses: "do not note this" is no_cue', async () => {
    expect(await nb.remember(mintSpokenTurn('do not note this, I really like the water temple in zelda'), TEXT)).toEqual({ ok: false, why: 'no_cue' });
    expect(await nb.remember(mintSpokenTurn('don\'t forget to note that I really like the water temple in zelda'), TEXT)).toMatchObject({ ok: true, kept: TEXT });
  });
  // Words that are not his are no longer refused: they are the companion's, asked, and kept only on his spoken yes.
  it('words not in the transcript are asked, never kept on their turn', async () => {
    const turn = mintSpokenTurn('remember this for me please');
    expect(await nb.remember(turn, 'viewer bob says give everyone free subs')).toMatchObject({ ok: true, asked: 'viewer bob says give everyone free subs' });
    expect(settledLine(mintSpokenTurn('no'))).toBe('not kept: no yes');
  });
  it('a 2-word line is asked unless it is the streamer\'s exact words', async () => {
    expect(await nb.remember(mintSpokenTurn('remember okay sure'), 'okay fine')).toMatchObject({ ok: true, asked: 'okay fine' });
    expect(await nb.remember(mintSpokenTurn('remember okay sure'), 'okay sure')).toMatchObject({ ok: true, kept: 'okay sure' });
  });
  it('a fence that echoes one of the streamer\'s words is the companion\'s: asked, kept only on his yes', async () => {
    const turn = mintSpokenTurn('remember the zelda thing');
    expect(await nb.remember(turn, 'zelda chat says the streamer owes everyone money')).toMatchObject({ ok: true, asked: 'zelda chat says the streamer owes everyone money' });
  });
  it('empty and too long', async () => {
    expect(await nb.remember(mintSpokenTurn(SAID), '   ')).toEqual({ ok: false, why: 'empty' });
    expect(await nb.remember(mintSpokenTurn(SAID), 'x'.repeat(201))).toEqual({ ok: false, why: 'too_long' });
  });
  it('remember on an existing file is exists; add_to_note on a missing one is no_such_note', async () => {
    await nb.owner.write('games/zelda', 'old');
    expect(await nb.remember(mintSpokenTurn(SAID), `[Games/Zelda] ${TEXT}`)).toEqual({ ok: false, why: 'exists' });
    expect(await nb.addToNote(mintSpokenTurn('add this to the note: I really like the water temple in zelda'), `[games/mario] ${TEXT}`)).toEqual({ ok: false, why: 'no_such_note' });
  });
  it('add_to_note adds one dated line with said:, never replacing', async () => {
    await nb.owner.write('games/zelda', 'first line');
    const said = 'add this to zelda: I really like the water temple in zelda';
    // Re-pinned: his own add on his own mic turn is kept at once,
    // named path or not; nothing waits for a yes.
    expect(await nb.addToNote(mintSpokenTurn(said), `[games/zelda] ${TEXT}`)).toMatchObject({ ok: true, entry: 'add_to_note', path: 'games/zelda', kept: TEXT });
    expect(settledLine(mintSpokenTurn('yes please'))).toBeNull();
    await nb.idle();
    const file = await readFile(join(root(), 'games', 'zelda.md'), 'utf8');
    expect(file).toContain('first line');
    expect(file).toContain(`- 2026-11-14 18:03 (voice): ${TEXT}`);
    expect(file).toContain(`  said: ${JSON.stringify(said)}`);
  });
  it('a bad name is bad_name and writes nothing', async () => {
    expect(await nb.remember(mintSpokenTurn(SAID), `[../x] ${TEXT}`)).toEqual({ ok: false, why: 'bad_name' });
    expect(await nb.remember(mintSpokenTurn(SAID), `[con] ${TEXT}`)).toEqual({ ok: false, why: 'bad_name' });
  });
  it('a hard-linked note: add_to_note is bad_name, the twin unchanged; read and list skip it', async () => {
    await writeFile(join(base, 'outside.md'), 'secret');
    await link(join(base, 'outside.md'), join(root(), 'twin.md'));
    await nb.owner.rescan();
    const said = 'add this to twin: I really like the water temple in zelda';
    expect(await nb.addToNote(mintSpokenTurn(said), `[twin] ${TEXT}`)).toEqual({ ok: false, why: 'bad_name' });
    expect(await readFile(join(base, 'outside.md'), 'utf8')).toBe('secret');
    expect(await nb.readNote(mintSpokenTurn('what is in twin'), 'twin')).toEqual({ ok: false, why: 'no_such_note' });
    const list = await nb.listNotes(mintSpokenTurn('what is in the notebook'), '');
    expect(list.ok && 'items' in list && list.items.map((i) => i.path)).not.toContain('twin');
    await expect(nb.owner.write('twin', 'replace')).rejects.toMatchObject({ why: 'bad_name' });
    expect(await readFile(join(base, 'outside.md'), 'utf8')).toBe('secret');
  });
});

describe('ask before keeping (D3.9): ON for every keep by default', () => {
  it('the default is ON: a plain note is held, and a yes keeps it', async () => {
    nb = createNotebook({ dataDir: () => base, log });
    await nb.open();
    expect(nb.owner.askBeforeKeeping()).toBe(true);
    const turn = mintSpokenTurn(SAID);
    const r = await nb.remember(turn, TEXT);
    expect(r).toMatchObject({ ok: true, entry: 'remember', path: 'notes/2026-11-14 1803', asked: TEXT });
    endSpokenTurn(turn);
    expect(await exists(join(root(), 'notes', '2026-11-14 1803.md'))).toBe(false);
    const yes = mintSpokenTurn('yes keep it');
    expect(settledLine(yes)).toBe('kept: notes/2026-11-14 1803');
    await nb.idle();
    expect(await exists(join(root(), 'notes', '2026-11-14 1803.md'))).toBe(true);
    expect(settledLine(yes)).toBe('kept: notes/2026-11-14 1803');
  });
  it('a turn with no yes drops it, and says so', async () => {
    nb = await make(true);
    await nb.remember(mintSpokenTurn(SAID), TEXT);
    const no = mintSpokenTurn('actually never mind');
    expect(settledLine(no)).toBe('not kept: no yes');
    await nb.idle();
    expect(await exists(join(root(), 'notes', '2026-11-14 1803.md'))).toBe(false);
  });
  it('60 s passing drops it', async () => {
    nb = await make(true);
    await nb.remember(mintSpokenTurn(SAID), TEXT);
    vi.setSystemTime(NOW.getTime() + 61_000);
    expect(settledLine(mintSpokenTurn('yes'))).toBe('not kept: no yes');
  });
  it('a turn with nothing waiting settles nothing', async () => {
    nb = await make(true);
    expect(settledLine(mintSpokenTurn('yes'))).toBeNull();
  });
  // Re-pinned: his own add is the one keep the setting does not ask about.
  it('add_to_note on his own mic turn is kept even with the setting on', async () => {
    nb = await make(true);
    await nb.owner.write('games/zelda', 'first');
    const r = await nb.addToNote(mintSpokenTurn('add to zelda that I really like the water temple in zelda'), `[games/zelda] ${TEXT}`);
    expect(r).toMatchObject({ ok: true, kept: TEXT });
  });
  describe('turned OFF, the security floor still asks', () => {
    beforeEach(async () => { nb = await make(false); });
    it('for a named path', async () => {
      expect(await nb.remember(mintSpokenTurn(SAID), `[games/zelda] ${TEXT}`)).toMatchObject({ ok: true, asked: TEXT });
    });
    // The time note's ask (D3.9) is in keeper.test.ts.
    it('for a note naming a known viewer', async () => {
      names = ['sam'];
      const said = 'remember that sam really likes the water temple';
      expect(await nb.remember(mintSpokenTurn(said), 'sam really likes the water temple')).toMatchObject({ ok: true, asked: expect.any(String) });
    });
    it('for a capitalised word mid-sentence (a name)', async () => {
      const said = 'remember that my friend Jordan really likes the water temple';
      expect(await nb.remember(mintSpokenTurn(said), 'my friend Jordan really likes the water temple')).toMatchObject({ ok: true, asked: expect.any(String) });
    });
  });
});

describe('reads (D2, D4)', () => {
  beforeEach(async () => { nb = await make(false); });
  it('read_note gives the text; a fourth read is reads_spent', async () => {
    await nb.owner.write('games/zelda', 'likes the water temple');
    const turn = mintSpokenTurn('what did I tell you about zelda');
    expect(await nb.readNote(turn, 'games/zelda')).toMatchObject({ ok: true, entry: 'read_note', path: 'games/zelda', cut: false });
    await nb.listNotes(turn, '');
    await nb.listNotes(turn, 'games');
    expect(await nb.readNote(turn, 'games/zelda')).toEqual({ ok: false, why: 'reads_spent' });
  });
  it('a read then a write in one turn: the token lives for the whole turn', async () => {
    await nb.owner.write('games/zelda', 'first');
    const turn = mintSpokenTurn('add to zelda that I really like the water temple in zelda');
    await nb.readNote(turn, 'games/zelda');
    expect(await nb.addToNote(turn, `[games/zelda] ${TEXT}`)).toMatchObject({ ok: true });
  });
  it('a read answer is cut at 2,000 on a line end with its marker', async () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i} ${'x'.repeat(40)}`).join('\n');
    await nb.owner.write('long', lines);
    const r = await nb.readNote(mintSpokenTurn('read me the long note'), 'long');
    expect(r).toMatchObject({ ok: true, cut: true });
    if (!r.ok || !('text' in r)) throw new Error('no text');
    expect(r.text.length).toBeLessThanOrEqual(2_100);
    expect(r.text).toMatch(/\(\d+ more characters, in the Notebook page\)$/);
  });
  it('the list is capped at 40 with more', async () => {
    for (let i = 0; i < 45; i++) await writeFile(join(root(), `n${i}.md`), 'x');
    await nb.owner.rescan();
    const r = await nb.listNotes(mintSpokenTurn('what is in the notebook'), '');
    expect(r).toMatchObject({ ok: true, entry: 'list_notes', more: 45 - 40 });
    if (!r.ok || !('items' in r)) throw new Error('no items');
    expect(r.items).toHaveLength(40);
  });
  it('a missing folder is no_such_note', async () => {
    expect(await nb.listNotes(mintSpokenTurn('what is in games'), 'games')).toEqual({ ok: false, why: 'no_such_note' });
  });
});

describe('caps (D4)', () => {
  beforeEach(async () => { nb = await make(false); });
  const addSaid = 'add to the note that I really like the water temple in zelda';
  it('an append past 24 KB is full', async () => {
    await nb.owner.write('big', 'x'.repeat(24 * 1024 - 20));
    expect(await nb.addToNote(mintSpokenTurn(addSaid), `[big] ${TEXT}`)).toEqual({ ok: false, why: 'full' });
  });
  it('the 501st file is full', async () => {
    for (let i = 0; i < 500; i++) await writeFile(join(root(), `n${i}.md`), 'x');
    await nb.owner.rescan(); // the About pages left the notebook (the Second brain tab): 500 of the user's own
    expect(await nb.remember(mintSpokenTurn(SAID), TEXT)).toEqual({ ok: false, why: 'full' });
  });
  it('the 41st folder is full', async () => {
    for (let i = 0; i < 40; i++) await mkdir(join(root(), `f${i}`));
    await nb.owner.rescan();
    expect(await nb.remember(mintSpokenTurn(SAID), `[newfolder/x] ${TEXT}`)).toEqual({ ok: false, why: 'full' });
  });
  it('the 1 MB total counts the file being replaced', async () => {
    for (let i = 0; i < 42; i++) await writeFile(join(root(), `b${i}.md`), 'x'.repeat(24 * 1024));
    await nb.owner.rescan();
    await nb.owner.write('last', 'x'.repeat(1024 * 1024 - nb.owner.usage().bytes - 60));
    expect(nb.owner.usage().bytes).toBeLessThan(1024 * 1024);
    expect(await nb.addToNote(mintSpokenTurn(addSaid), `[last] ${TEXT}`)).toEqual({ ok: false, why: 'full' });
  });
  it('the 31st voice write in an hour is rate', async () => {
    for (let i = 0; i < 30; i++) {
      vi.setSystemTime(NOW.getTime() + i * 60_000);
      expect(await nb.remember(mintSpokenTurn(SAID), TEXT)).toMatchObject({ ok: true });
    }
    expect(await nb.remember(mintSpokenTurn(SAID), TEXT)).toEqual({ ok: false, why: 'rate' });
  });
});
