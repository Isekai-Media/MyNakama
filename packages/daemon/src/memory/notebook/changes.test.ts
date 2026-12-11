/**
 * The Brain updates and deletes a notebook note, each behind the streamer's spoken yes (acceptance 6; the door's
 * AMENDMENT 3). Red first: neither entry existed ("No entry replaces or deletes").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerText, mintSpokenTurn, settledLine } from './door.js';
import { createNotebook, type Notebook } from './index.js';

const NOW = new Date('2026-11-28T17:25:00');
const log = { info: () => undefined, warn: () => undefined };
let base: string;
let nb: Notebook;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  base = await mkdtemp(join(tmpdir(), 'nakama-nbchange-'));
  nb = createNotebook({ dataDir: () => base, log });
  await nb.open();
  await nb.owner.write('streaming idea', '---\ntype: notebook-note\nby: companion\n---\nFirst-stream ideas: introduce yourself.\n');
});
afterEach(async () => {
  await nb.dispose();
  vi.useRealTimers();
  await rm(base, { recursive: true, force: true });
});
const file = (rel: string) => readFile(join(base, 'notebook', `${rel}.md`), 'utf8');
const exists = (rel: string) => stat(join(base, 'notebook', `${rel}.md`)).then(() => true, () => false);

describe('delete_note', () => {
  it('asks first; the streamer\'s yes deletes the note', async () => {
    const r = await nb.deleteNote(mintSpokenTurn('delete that streaming idea note'), 'streaming idea');
    expect(r).toEqual({ ok: true, entry: 'delete_note', path: 'streaming idea', asked: '' });
    expect(answerText(r)).toMatch(/next spoken yes deletes streaming idea; ask them "are you sure"/);
    expect(await exists('streaming idea')).toBe(true); // nothing yet
    expect(settledLine(mintSpokenTurn('yes, delete it'))).toBe('deleted: streaming idea');
    await nb.idle();
    expect(await exists('streaming idea')).toBe(false);
  });

  it('a non-yes ("add it for like nine PM", a maybe, a no) deletes nothing', async () => {
    for (const said of ['I would say maybe add it for like nine PM, ten AM', 'maybe', 'no keep it']) {
      await nb.deleteNote(mintSpokenTurn('delete the streaming idea note'), 'streaming idea');
      expect(settledLine(mintSpokenTurn(said)), said).toBe('not kept: no yes');
      await nb.idle();
      expect(await exists('streaming idea'), said).toBe(true);
    }
  });

  it('the seeded pages, the companions\' folder and a missing note are refused', async () => {
    const turn = () => mintSpokenTurn('delete it');
    expect(await nb.deleteNote(turn(), 'about-user')).toEqual({ ok: false, why: 'protected' });
    expect(await nb.deleteNote(turn(), 'companions/fox')).toEqual({ ok: false, why: 'protected' });
    expect(await nb.deleteNote(turn(), 'no such thing')).toEqual({ ok: false, why: 'no_such_note' });
  });

  it('only a spoken turn: no token, no delete', async () => {
    expect(await nb.deleteNote({} as never, 'streaming idea')).toEqual({ ok: false, why: 'not_spoken_turn' });
  });
});

describe('update_note', () => {
  it('asks first; on the yes the text is replaced, the header kept, and the yes recorded', async () => {
    const r = await nb.updateNote(mintSpokenTurn('change the streaming idea note to say War Dogs at nine'), '[streaming idea] First stream: War Dogs at 9 PM.');
    expect(r).toMatchObject({ ok: true, entry: 'update_note', path: 'streaming idea', asked: 'First stream: War Dogs at 9 PM.' });
    expect(await file('streaming idea')).toContain('introduce yourself');
    expect(settledLine(mintSpokenTurn('yes'))).toBe('changed: streaming idea');
    await nb.idle();
    const text = await file('streaming idea');
    // The change is written in the one notebook markdown template: header kept, a title, then its sections.
    expect(text).toMatch(/^---\ntype: notebook-note\nby: companion\n---\n# Streaming idea\n\n## Note\n\nFirst stream: War Dogs at 9 PM\.\n\n## Changed\n/);
    expect(text).not.toContain('introduce yourself');
    expect(text).toMatch(/said: "yes"/);
  });

  it('a non-yes leaves the note as it was', async () => {
    await nb.updateNote(mintSpokenTurn('change the streaming idea note'), '[streaming idea] Something else.');
    expect(settledLine(mintSpokenTurn('add it for like nine PM'))).toBe('not kept: no yes');
    await nb.idle();
    expect(await file('streaming idea')).toContain('introduce yourself');
  });
});
