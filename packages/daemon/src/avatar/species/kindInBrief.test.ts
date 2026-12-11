/**
 * The live brief names the creature from the companion in use: the shipped companion's `companion.json` says what it
 * is (`kind`), the companions list reads it, and the body words it. The first sentence is pinned whole. Since port
 * S10, Part A, the old package (`props/d3/`) is in no brief: not its kind, not its portrait.txt.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { CompanionBody, LOOK_MAX_CHARS } from '../body.js';
import { COMPANION_LOOK_MAX_CHARS, listCompanions, type InstalledCompanion } from './companions.js';
import { libraryPackageFiles } from './packageFiles.js';
import { BodyPortrait } from './portrait.js';

const FIRST_SENTENCE = (what: string): string =>
  'SELF BRIEF (from Nakama; sent when you are turned on, and again only when your body changes): ' +
  `you are ${what} that lives on the streamer's screen, drawn by Nakama over their stream. `;

const files = libraryPackageFiles(() => fileURLToPath(new URL('../../../../../library', import.meta.url)));
const shipped = async (): Promise<InstalledCompanion[]> => (await listCompanions(files)).installed;

/** The brief as `index.ts` composes it: the body's kind and look are the companion's in use, from its manifest. */
async function briefOf(chosen: string | null, companions: () => Promise<readonly InstalledCompanion[]> = shipped): Promise<string> {
  const species = new BodyPortrait({ chosen: () => chosen, companions });
  await species.refresh();
  expect(species.get().length).toBeLessThanOrEqual(COMPANION_LOOK_MAX_CHARS);
  return new CompanionBody({ send: () => undefined, kind: () => species.kind(), look: () => species.get() }).page();
}

/** The fox's look line (package 1.1.0): the default since swap part 1, and still the default with the dragon back. */
const FOX_LOOK = '\nlook: Body: Fox, a fox. Size: 0.5 m tall, 0.54 m long. Stays in: stand, sit, lie, sleep, walk, run, sprint, dance, trot, prance, stalk, walk_sniff, hunt_sprint. Moves (109): ';

/** Port S8, Part B: with the shipped Fox chosen, the brief is the fox's, read from its manifest by the library's
 *  own checked readers; the look line is short enough that the body keeps it. */
describe('the brief with the shipped Fox chosen', () => {
  it('names a fox and carries its look line from the manifest', async () => {
    expect(COMPANION_LOOK_MAX_CHARS).toBeLessThanOrEqual(LOOK_MAX_CHARS);
    const page = await briefOf('fox');
    expect(page.startsWith(FIRST_SENTENCE('a fox, a companion'))).toBe(true);
    expect(page).toContain(FOX_LOOK);
    expect(page).not.toContain('dragon');
  });
});

/** Swap part 1: with nothing chosen the shipped library's companion is the fox, and the brief is its own. */
describe('the brief with nothing chosen, on the shipped library', () => {
  it('names a fox and carries the fox`s look line from its manifest', async () => {
    const page = await briefOf(null);
    expect(page.startsWith(FIRST_SENTENCE('a fox, a companion'))).toBe(true);
    expect(page).toContain(FOX_LOOK);
    expect(page).not.toContain('dragon');
  });
});

/** Port S10, Part A: a settings file that still holds the retired `d3` gets the default's brief. */
describe.each(['d3'])('the brief with a saved `%s`, on the shipped library', (saved) => {
  it('is the fox`s, word for word the brief of a first run', async () => {
    const page = await briefOf(saved);
    expect(page.startsWith(FIRST_SENTENCE('a fox, a companion'))).toBe(true);
    expect(page).toContain(FOX_LOOK);
    expect(page).toBe(await briefOf(null));
    expect(page).not.toContain('dragon');
  });
});

/** Swap part 2: the dragon is installed again under its id, so a saved `dragon` gets the dragon's own brief. */
describe('the brief with a saved `dragon`, on the shipped library (swap part 2)', () => {
  it('names a dragon and carries the dragon`s look line, not the default`s', async () => {
    const page = await briefOf('dragon');
    expect(page.startsWith(FIRST_SENTENCE('a dragon, a companion'))).toBe(true);
    expect(page).toContain('\nlook: Body: Dragon, a dragon. Size: 0.68 m tall, 1 m long. Stays in: stand, sit, lie, sleep, walk, run, dance, hover, ');
    expect(page).not.toContain(FOX_LOOK);
  });
});

describe('the brief`s first sentence, from the shipped companion`s manifest', () => {
  it('never the companion`s name: with the kind taken out, the same companion is simply a companion', async () => {
    const unkinded = async (): Promise<InstalledCompanion[]> =>
      (await shipped()).map((c) => {
        const { kind: _kind, ...info } = c.info;
        const { kind: _word, ...manifest } = c.manifest;
        return { ...c, info, manifest };
      });
    const page = await briefOf(null, unkinded);
    expect(page.startsWith(FIRST_SENTENCE('a companion'))).toBe(true);
    expect(page.slice(0, FIRST_SENTENCE('a companion').length)).not.toContain('Fox');
  });
});
