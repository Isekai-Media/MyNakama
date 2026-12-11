/**
 * THE WORDS SAY WHAT THE CODE DOES.
 * The rule keeps his own add with no ask, whatever "Ask before keeping" reads; the stored setting
 * cannot tell "never touched" from "turned on by him", so the setting stays as it is and the words follow the code.
 * Each claim of the Notebook page's hint (`ASK_HINT`) and of the Brain's rule (`YES_RULE`) is pinned here next to the
 * behaviour that makes it true, on the real notebook door and the real `yesNeed`, so neither text can drift again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mintSpokenTurn } from '../notebook/door.js';
import { createNotebook, type Notebook } from '../notebook/index.js';
import { YES_RULE, yesNeed } from './theYes.js';

/** The hint as the Notebook page shows it, read from its source: the daemon does not import the UI. */
const PANEL = fileURLToPath(new URL('../../../../ui/src/pages/notebook/NotebookPanel.tsx', import.meta.url));
const ASK_HINT = (() => {
  const m = /const ASK_HINT =\s*'((?:[^'\\]|\\.)*)';/.exec(readFileSync(PANEL, 'utf8'));
  if (!m) throw new Error('ASK_HINT not found in NotebookPanel.tsx');
  return m[1]!.replace(/\\'/g, "'");
})();
/** The rule as one line, so a claim may cross the source's line breaks. */
const RULE = YES_RULE.replace(/\s+/g, ' ');

const NOTE = 'stream/today';
const flog = { info: () => undefined, warn: () => undefined };
let base: string;
let nb: Notebook | undefined;

/** The four ways his settings file can be: none, never touched (an active note picked), on by him, off again. */
type Setting = 'no file' | 'never touched' | 'on by him' | 'off again';
const SETTINGS: Setting[] = ['no file', 'never touched', 'on by him', 'off again'];
async function open(setting: Setting): Promise<Notebook> {
  const n = createNotebook({ dataDir: () => base, log: flog, knownNames: () => ['Kestrel'] });
  await n.open();
  await n.owner.write(NOTE, 'Stream plan\n');
  if (setting === 'never touched') await n.owner.setActive(NOTE);
  if (setting === 'on by him') await n.owner.setAskBeforeKeeping(true);
  if (setting === 'off again') { await n.owner.setAskBeforeKeeping(true); await n.owner.setAskBeforeKeeping(false); }
  const file = await readFile(join(base, 'notebook', '.notebook.json'), 'utf8').catch(() => null);
  expect(file === null, `${setting}: settings file`).toBe(setting === 'no file');
  return n;
}
const add = (n: Notebook, said: string, line: string) => n.addToNote(mintSpokenTurn(said), `[${NOTE}] ${line}`);

beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'nakama-ask-words-')); });
afterEach(async () => {
  await nb?.dispose();
  nb = undefined;
  vi.clearAllMocks();
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('ASK_HINT: each claim on the Notebook page, and the door that makes it true', () => {
  it('"adding a line to a note in your own words, spoken or typed, saves at once either way": kept at once in all four settings', async () => {
    expect(ASK_HINT).toMatch(/Adding a line to a note in your own words, spoken or typed, saves at once either way/);
    for (const setting of SETTINGS) {
      nb = await open(setting);
      expect(await add(nb, 'add to the stream note that we raid at nine', 'we raid at nine'), setting).toMatchObject({ ok: true, entry: 'add_to_note', kept: 'we raid at nine' });
      await nb.dispose(); nb = undefined;
      await rm(join(base, 'notebook'), { recursive: true, force: true });
    }
  });

  it('"and is said aloud": the hint promises the spoken line the ask gives (its turn pins it, notebook/addNoYes)', () => {
    expect(ASK_HINT).toMatch(/is said aloud/);
  });

  it('"a line about a person, a change or a delete still asks"', async () => {
    expect(ASK_HINT).toMatch(/a line about a person, a change or a delete still asks/);
    nb = await open('off again');
    expect(await add(nb, 'add to the stream note that Kestrel hosts the raid', 'Kestrel hosts the raid')).toMatchObject({ ok: true, asked: 'Kestrel hosts the raid' });
    expect(await nb.updateNote(mintSpokenTurn('replace the stream note with we are off today'), `[${NOTE}] we are off today`)).toMatchObject({ ok: true, entry: 'update_note', asked: 'we are off today' });
    expect(await nb.deleteNote(mintSpokenTurn('delete the stream note'), NOTE)).toMatchObject({ ok: true, entry: 'delete_note', asked: '' });
  });

  it('"remember this ... waits for your yes" while on (its default)', async () => {
    expect(ASK_HINT).toMatch(/"remember this"/);
    expect(ASK_HINT).toMatch(/waits for your yes/);
    nb = await open('no file');
    expect(await nb.remember(mintSpokenTurn('remember that the raid is at nine'), 'the raid is at nine')).toMatchObject({ ok: true, asked: 'the raid is at nine' });
  });

  it('"turned off, it keeps your own words at once, but still asks for a named note, a reminder or a note about a person"', async () => {
    expect(ASK_HINT).toMatch(/Turned off, it keeps your own words at once, but still asks for a named note, a reminder or a note about a person/);
    nb = await open('off again');
    expect(await nb.remember(mintSpokenTurn('remember that the raid is at nine'), 'the raid is at nine')).toMatchObject({ ok: true, kept: 'the raid is at nine' });
    expect(await nb.remember(mintSpokenTurn('remember in the games note that the raid is at ten'), '[games/raids] the raid is at ten')).toMatchObject({ ok: true, asked: 'the raid is at ten' });
    expect(await nb.remember(mintSpokenTurn('remind me at nine to start the raid'), 'at 21:00 start the raid')).toMatchObject({ ok: true, asked: 'start the raid', remind: expect.any(String) });
    expect(await nb.remember(mintSpokenTurn('remember that Kestrel hosts on friday'), 'Kestrel hosts on friday')).toMatchObject({ ok: true, asked: 'Kestrel hosts on friday' });
  });
});

describe('YES_RULE: each claim of the Brain\'s rule, and the code that makes it true', () => {
  it('no longer says an added line in the notes is held', () => {
    expect(RULE).not.toMatch(/an added line included/);
    expect(RULE).not.toMatch(/notebook \(a new note, an added line/);
  });

  it('"a line the streamer asked to add to a note already there" does not ask; a rewrite, rename or move of it does', () => {
    expect(RULE).toMatch(/any rewrite, rename or move of a note already in the notes that the streamer asked for/);
    expect(RULE).toMatch(/What does not ask[^.]*a line the streamer asked to add to a note already there/);
    expect(yesNeed({ do: 'append', in: 'notes' }, { job: 'asked', exists: true })).toBeNull();
    expect(yesNeed({ do: 'write', in: 'notes' }, { job: 'asked', exists: true })).toBe('hold');
    expect(yesNeed({ do: 'move', in: 'notes' }, { job: 'asked', exists: true })).toBe('hold');
    expect(yesNeed({ do: 'delete', in: 'notes' }, { job: 'asked', exists: true })).toBe('hold');
  });

  it('"the Brain\'s jobs never change the streamer\'s notebook: only its own rows do"', () => {
    expect(RULE).toMatch(/The Brain's jobs never change the streamer's notebook: only the notebook's own rows do \(`notebook\/voice\.ts`\)/);
    for (const op of ['write', 'append', 'move', 'delete']) expect(yesNeed({ do: op, in: 'notebook' }, { job: 'asked' }), op).toBe('refuse');
  });

  it('"a line added by their own sentence, spoken or typed, is kept at once, whatever Ask before keeping reads, and said aloud"', async () => {
    expect(RULE).toMatch(/a line the streamer adds to a note by their own sentence, spoken or typed, is kept at once, whatever "Ask before keeping" reads, and Nakama says aloud what it added and to which note/);
    for (const setting of ['no file', 'on by him'] as const) {
      nb = await open(setting);
      expect(await add(nb, 'add to the stream note that we raid at nine', 'we raid at nine'), setting).toMatchObject({ ok: true, kept: 'we raid at nine' });
      await nb.dispose(); nb = undefined;
      await rm(join(base, 'notebook'), { recursive: true, force: true });
    }
  });

  it('"a new note waits while it is on; with it off, kept at once in their own words with no note name, time or person"', async () => {
    expect(RULE).toMatch(/a new note the streamer asks to keep waits for the yes while "Ask before keeping" is on; with it off, it is kept at once when it is in their own words, with no note name, time or person in it/);
    nb = await open('on by him');
    expect(await nb.remember(mintSpokenTurn('remember that the raid is at nine'), 'the raid is at nine')).toMatchObject({ ok: true, asked: 'the raid is at nine' });
    await nb.owner.setAskBeforeKeeping(false);
    expect(await nb.remember(mintSpokenTurn('remember that the raid is at ten'), 'the raid is at ten')).toMatchObject({ ok: true, kept: 'the raid is at ten' });
  });

  it('"a reminder, a line or note that names a person, a changed or deleted note, and what the companion offers on its own always wait"', async () => {
    expect(RULE).toMatch(/a reminder, a line or note that names a person, a changed or deleted note, and anything the companion offers on its own always wait for the yes/);
    nb = await open('off again');
    expect(await add(nb, 'add to the stream note that Kestrel hosts the raid', 'Kestrel hosts the raid')).toMatchObject({ asked: 'Kestrel hosts the raid' });
    expect(await nb.remember(mintSpokenTurn('remind me at nine to start the raid'), 'at 21:00 start the raid')).toMatchObject({ asked: 'start the raid' });
    expect(await nb.updateNote(mintSpokenTurn('replace the stream note with we are off today'), `[${NOTE}] we are off today`)).toMatchObject({ asked: 'we are off today' });
    // The companion's own suggestion: the Brain's wording on a turn whose sentence asked for no keep.
    expect(await nb.remember(mintSpokenTurn('that raid went well'), 'the raid went well')).toMatchObject({ asked: 'the raid went well' });
  });
});
