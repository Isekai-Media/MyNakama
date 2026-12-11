/**
 * The Spellbook: one companion's book of commands, built
 * on demand from its installed manifest and Nakama's real control surface (the skill book), never stored. Every
 * command line it prints is a skill line the contract's own reader takes and resolves.
 *
 * The flier is the D3 dragon's companion package 1.2.0, trimmed to the fields the builder reads
 * (`__fixtures__/dragon-upgraded-1.2.0.spellbook.json`, a frozen trim: its numbers do not move with a repack). The walker is
 * the shipped Fox, read by the library's own reader. The two V1 companions (the
 * dragon 1.3.0 among them) each get their own book, pinned at the end.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { SKILL_BOOK, resolveSkill, takeSkill } from '@nakama/contracts/skillBook';
import { companionCanFly } from '@nakama/contracts/companion';
import { SPELLBOOK_CHAPTERS, SPELLBOOK_ROUTE, agentLines, type Spellbook } from '@nakama/contracts/spellbook';
import { ANY_ENERGY } from '@nakama/contracts/settings';
import { ANY_ENERGY_RULE, CompanionBody, SHEET_LINE_MAX_CHARS } from '../avatar/body.js';
import { COMPANION_ENERGIES } from '../settings/companionPrefs.js';
import { listCompanions } from '../avatar/species/companions.js';
import { libraryPackageFiles } from '../avatar/species/packageFiles.js';
import { companionSheetLines } from './companionSheet.js';
import { SPELL_SURFACE, buildSpellbook, manifestWorld } from './spellbook.js';

const DRAGON = JSON.parse(readFileSync(new URL('./__fixtures__/dragon-upgraded-1.2.0.spellbook.json', import.meta.url), 'utf8')) as Record<string, unknown>;

async function shippedFox(): Promise<Record<string, unknown>> {
  const files = libraryPackageFiles(() => fileURLToPath(new URL('../../../../library', import.meta.url)));
  return (await listCompanions(files)).installed.find((c) => c.info.id === 'fox')!.manifest;
}

const lines = (book: Spellbook): string[] => book.chapters.flatMap((c) => c.pages.flatMap(agentLines));
const chapter = (book: Spellbook, id: string) => book.chapters.find((c) => c.id === id)!;
const linesOf = (book: Spellbook, id: string): string[] => chapter(book, id).pages.flatMap(agentLines);

describe('the book of a flier (the dragon 1.2.0)', () => {
  const book = buildSpellbook(DRAGON, SPELL_SURFACE);

  it('is the Grimoire v2 shape: the five chapters in order, each with an overview and pages, for this companion', () => {
    expect(book.companion).toEqual({ id: 'dragon', name: 'Dragon' });
    expect(book.title).toContain('Dragon');
    expect(book.chapters.map((c) => [c.id, c.title, c.icon])).toEqual(SPELLBOOK_CHAPTERS.map((c) => [c.id, c.title, c.icon]));
    for (const c of book.chapters) {
      expect(c.overview.length).toBeGreaterThan(0);
      expect(c.pages.length).toBeGreaterThan(0);
      for (const p of c.pages) expect(p.title.length * p.text.length).toBeGreaterThan(0);
    }
  });

  it('"fly to the left and do a celebration": the commands come from its own pages, and resolve to the right moves', () => {
    const takeOff = linesOf(book, 'movement').find((l) => l === 'SKILL take_off');
    const left = linesOf(book, 'movement').find((l) => l === 'SKILL go_side left');
    const dance = linesOf(book, 'dances').find((l) => l === 'SKILL play dance');
    expect([takeOff, left, dance]).toEqual(['SKILL take_off', 'SKILL go_side left', 'SKILL play dance']);
    // The one line that asks for all three, as the Routines chapter writes it.
    const together = 'SKILL improvise take_off, go_side left, play dance';
    expect(linesOf(book, 'routines')).toContain(together);
    const r = resolveSkill(SKILL_BOOK, manifestWorld(DRAGON, SPELL_SURFACE), takeSkill(together).line!);
    expect(r).toEqual({ ok: true, row: 'improvise', act: { kind: 'steps', steps: [{ field: 'action', name: 'hover' }, { field: 'place', name: 'left' }, { field: 'action', name: 'dance' }] } });
  });

  it('has a flying page, whose lines are the air rows its own clips answer', () => {
    const air = chapter(book, 'movement').pages.find((p) => /air/i.test(p.title))!;
    expect(agentLines(air)).toEqual(expect.arrayContaining(['SKILL take_off', 'SKILL fly', 'SKILL glide', 'SKILL land', 'SKILL loop', 'SKILL dive']));
    expect(air.text.join(' ')).toContain('`hover`');
  });

  it('names its four energies in order, in its own words, then any', () => {
    const energy = chapter(book, 'movement').pages.find((p) => agentLines(p).includes('SKILL energy calm'))!;
    // The 1.2.0 fixture carries no `set` labels, so no Showcase 2 (the shipped two are pinned below).
    expect(agentLines(energy)).toEqual(['SKILL energy idle', 'SKILL energy calm', 'SKILL energy lively', 'SKILL energy hyper', `SKILL energy ${ANY_ENERGY}`]);
    expect(energy.text.join(' ')).toContain('slow flight, glides and hovering');
  });

  // B3 in the Brain's book (the final movement-body run on d64416ca, row body-energy-any): the stage lists "any" for every
  // body that picks its own level, so the CHAPTER says it is no level, in the body block's one sentence, and offers it.
  it('says "any" is an energy and not a level, in the body block\'s words, and offers SKILL energy any', () => {
    const energy = chapter(book, 'movement').pages.find((p) => agentLines(p).includes('SKILL energy calm'))!;
    expect(energy.text.join('\n')).toContain(ANY_ENERGY_RULE);
    expect(agentLines(energy)).toContain(`SKILL energy ${ANY_ENERGY}`);
    expect(resolveSkill(SKILL_BOOK, manifestWorld(DRAGON, SPELL_SURFACE), takeSkill(`SKILL energy ${ANY_ENERGY}`).line!)).toMatchObject({ ok: true });
    // Never a bullet among the levels, and the mood example ends on a real level.
    expect(energy.text.some((l) => l.startsWith(`• \`${ANY_ENERGY}\``))).toBe(false);
    expect(energy.text.join('\n')).not.toMatch(new RegExp(`\\b${ANY_ENERGY}\\.\`\\.`));
  });

  it('a body that cannot pick its own level gets no "any" line and no SKILL energy any', () => {
    const levelsOnly = buildSpellbook(DRAGON, { ...SPELL_SURFACE, energies: COMPANION_ENERGIES });
    const energy = chapter(levelsOnly, 'movement').pages.find((p) => agentLines(p).includes('SKILL energy calm'))!;
    expect(energy.text.join('\n')).not.toContain(ANY_ENERGY_RULE);
    expect(agentLines(energy)).toEqual(['SKILL energy idle', 'SKILL energy calm', 'SKILL energy lively', 'SKILL energy hyper']);
  });

  it('says what its alert dances look like, and gives no line to play one', () => {
    const dances = chapter(book, 'dances');
    const text = dances.pages.flatMap((p) => p.text).join('\n');
    expect(text).toContain('`dance_wing_clap`');
    expect(text).toContain('`air_event_sub`');
    expect(linesOf(book, 'dances').some((l) => /event_|dance_wing_clap/.test(l))).toBe(false);
  });
});

describe('every command line is a real command', () => {
  for (const [who, manifest] of [['the dragon 1.2.0', async () => DRAGON], ['the shipped Fox', shippedFox]] as const) {
    it(`${who}: each line is one skill line, an available row, and a move line resolves against what the manifest offers`, async () => {
      const m = await manifest();
      const book = buildSpellbook(m, SPELL_SURFACE), world = manifestWorld(m, SPELL_SURFACE);
      const all = lines(book);
      expect(all.length).toBeGreaterThan(10);
      for (const line of all) {
        const taken = takeSkill(line);
        expect(taken.text, line).toBe('');
        const row = SKILL_BOOK.rows.find((r) => r.name === taken.line!.row);
        expect(row?.status, line).toBe('available');
        if (!('seat' in row!.target)) expect(resolveSkill(SKILL_BOOK, world, taken.line!).ok, line).toBe(true);
      }
      expect(new Set(all).size).toBe(all.length);
    });
  }

  it('a `play` line names only a clip the package offers the brain', () => {
    const offered = new Set((DRAGON.brain as { clips: Array<{ clip: string }> }).clips.map((c) => c.clip));
    for (const line of lines(buildSpellbook(DRAGON, SPELL_SURFACE)).filter((l) => l.startsWith('SKILL play '))) expect(offered.has(line.slice('SKILL play '.length))).toBe(true);
  });

  it('a row the surface does not hold is never printed, whatever the manifest says', () => {
    const narrow = { ...SPELL_SURFACE, book: { ...SKILL_BOOK, rows: SKILL_BOOK.rows.filter((r) => r.name !== 'go_side') } };
    expect(lines(buildSpellbook(DRAGON, narrow)).some((l) => l.includes('go_side'))).toBe(false);
  });
});

describe('a companion that does not fly', () => {
  it('the shipped Fox gets no flying page and no air line', async () => {
    const book = buildSpellbook(await shippedFox(), SPELL_SURFACE);
    expect(chapter(book, 'movement').pages.some((p) => /air/i.test(p.title))).toBe(false);
    const air = new Set(SKILL_BOOK.rows.filter((r) => r.needs === 'fly').map((r) => r.name));
    expect(lines(book).some((l) => air.has(l.split(' ')[1]!) || l.includes('take_off'))).toBe(false);
  });

  it('the dragon with its flight taken away loses only the flying page', () => {
    const grounded = { ...DRAGON, canFly: false, locomotion: { flight: false } };
    const book = buildSpellbook(grounded, SPELL_SURFACE);
    expect(chapter(book, 'movement').pages.some((p) => /air/i.test(p.title))).toBe(false);
    expect(linesOf(book, 'routines').some((l) => l.includes('take_off'))).toBe(false);
    expect(linesOf(book, 'movement')).toContain('SKILL go_side left');
  });
});

describe('the brain reads it: the companion sheet points at it, bounded', () => {
  it('names the route and the chapters, every line inside the sheet bound', async () => {
    const files = libraryPackageFiles(() => fileURLToPath(new URL('../../../../library', import.meta.url)));
    const fox = (await listCompanions(files)).installed.find((c) => c.info.id === 'fox')!;
    const sheet = companionSheetLines(fox);
    const pointer = sheet.filter((l) => l.startsWith('spellbook'));
    expect(pointer.join('\n')).toContain(SPELLBOOK_ROUTE);
    for (const c of SPELLBOOK_CHAPTERS) expect(pointer.join('\n')).toContain(c.title);
    for (const l of sheet) expect(l.length).toBeLessThanOrEqual(SHEET_LINE_MAX_CHARS);
    // In the rendered brief, inside the sheet's fence (whose cleaner keeps no slash: the route reads as words there).
    const page = new CompanionBody({ send: () => undefined, sheet: () => sheet }).pageParts().body;
    expect(page).toContain(`spellbook chapters: ${SPELLBOOK_CHAPTERS.map((c) => c.title).join(', ')}`);
    expect(page).toContain('GET api spellbook');
  });
});

describe('can it fly: the contract\'s one rule (F5, fields with no reader)', () => {
  it('the book\'s world and the brain\'s sheet say it flies exactly when companionCanFly does, on every shape', () => {
    const shapes: unknown[] = [(DRAGON.locomotion as Record<string, unknown>).flight, false, null, [], undefined, 'yes'];
    for (const flight of shapes) {
      const m = { ...DRAGON, locomotion: { ...(DRAGON.locomotion as Record<string, unknown>), flight } };
      const fly = companionCanFly(m);
      expect(fly, String(flight)).toBe(flight !== null && typeof flight === 'object' && !Array.isArray(flight));
      expect(manifestWorld(m, SPELL_SURFACE).registry!.body!.fly, String(flight)).toBe(fly);
      const sheet = companionSheetLines({ info: { id: 'd', name: 'D', kind: 'dragon' }, manifest: m } as unknown as Parameters<typeof companionSheetLines>[0]);
      expect(sheet.includes('flies: yes, it can take off, hover, fly and land'), String(flight)).toBe(fly);
    }
  });
});

/** Swap part 2: a book for each of the two V1 companions, read from the shipped library. */
describe('the shipped companions each have their own book', () => {
  const shipped = async (id: string) => {
    const files = libraryPackageFiles(() => fileURLToPath(new URL('../../../../library', import.meta.url)));
    return (await listCompanions(files)).installed.find((c) => c.info.id === id)!.manifest;
  };
  for (const [id, flies] of [['dragon', true], ['fox', false]] as const) {
    it(`${id}: its own book, every line a real command, and a flying page only if it flies`, async () => {
      const m = await shipped(id);
      expect(companionCanFly(m)).toBe(flies);
      const book = buildSpellbook(m, SPELL_SURFACE), world = manifestWorld(m, SPELL_SURFACE);
      expect(book.companion.id).toBe(id);
      expect(book.chapters.map((c) => c.id)).toEqual(SPELLBOOK_CHAPTERS.map((c) => c.id));
      const all = lines(book);
      expect(all.length).toBeGreaterThan(10);
      for (const line of all) {
        const taken = takeSkill(line), row = SKILL_BOOK.rows.find((r) => r.name === taken.line!.row);
        expect(row?.status, line).toBe('available');
        if (!('seat' in row!.target)) expect(resolveSkill(SKILL_BOOK, world, taken.line!).ok, line).toBe(true);
      }
      expect(chapter(book, 'movement').pages.some((p) => /air/i.test(p.title))).toBe(flies);
      expect(all.includes('SKILL take_off')).toBe(flies);
    });
  }
});

/** The base set: Showcase 2 in every shipped companion's Movement chapter; flying only in the flier's. */
describe('the two shipped companions (the base set)', () => {
  const LIB = new URL('../../../../library/companions/', import.meta.url);
  const shipped = (path: string) => JSON.parse(readFileSync(new URL(`${path}/companion.json`, LIB), 'utf8')) as Record<string, unknown>;
  for (const path of ['winged-quadruped/dragon', 'ground-quadruped/fox']) {
    it(`${path}: the Movement chapter offers Showcase 2 by a line that resolves, and the air only to a flier`, () => {
      const m = shipped(path), book = buildSpellbook(m), move = linesOf(book, 'movement');
      expect(move).toContain('SKILL play showcase');
      expect(resolveSkill(SKILL_BOOK, manifestWorld(m, SPELL_SURFACE), takeSkill('SKILL play showcase').line!)).toMatchObject({ ok: true });
      const flies = companionCanFly(m);
      expect(flies).toBe(path.startsWith('winged'));
      expect(move.some((l) => /^SKILL (take_off|fly|glide|land|loop|dive)$/.test(l)), 'air rows').toBe(flies);
    });
  }

  it('a companion with no Hyper move on its base is not offered Showcase 2', () => {
    const m = shipped('ground-quadruped/fox');
    const bare = { ...m, clips: (m.clips as Array<Record<string, unknown>>).map(({ set: _set, ...c }) => c) };
    expect(linesOf(buildSpellbook(bare), 'movement')).not.toContain('SKILL play showcase');
  });
});

describe('chapters locked by connection health', () => {
  const pageOf = (book: Spellbook, title: string) => chapter(book, 'app').pages.find((p) => p.title === title)!;
  const obsTitle = SKILL_BOOK.chapters.find((c) => c.id === 'obs')!.title;

  it('red from the walk: OBS down, the OBS page offers no line; it is shown locked with "OBS is not connected"', () => {
    const open = pageOf(buildSpellbook(DRAGON, SPELL_SURFACE), obsTitle);
    expect(agentLines(open)).toContain('SKILL look');
    const book = buildSpellbook(DRAGON, { ...SPELL_SURFACE, locks: { obs: 'OBS is not connected' } });
    const locked = pageOf(book, obsTitle);
    expect(locked.agent).toBeUndefined();
    expect(locked.locked).toEqual({ connector: 'obs', why: 'OBS is not connected', agent: open.agent });
    expect(locked.text[0]).toBe('Locked: OBS is not connected.');
    expect(lines(book)).not.toContain('SKILL look');
  });

  it('Streamer.bot down takes `ask_chat` off the helpers page and names why; the other helper, OBS and Memory stay open', () => {
    const book = buildSpellbook(DRAGON, { ...SPELL_SURFACE, locks: { chat: 'Streamer.bot is not connected', moderation: 'Streamer.bot is not connected' } });
    const helpers = book.chapters.flatMap((c) => c.pages).find((p) => p.title === 'Its two helpers')!;
    expect(helpers.text.some((l) => l.includes('`ask_chat`') && l.includes('(locked: Streamer.bot is not connected)'))).toBe(true);
    expect(lines(book).some((l) => l.startsWith('SKILL ask_chat'))).toBe(false);
    expect(lines(book)).toContain('SKILL ask_data WORDS');
    expect(pageOf(book, obsTitle).locked).toBeUndefined();
    expect(linesOf(book, 'app')).toContain('SKILL look');
    expect(linesOf(book, 'app').some((l) => l.startsWith('SKILL recall'))).toBe(true);
  });

  it('no locks: the book is the same as before', () => {
    expect(buildSpellbook(DRAGON, { ...SPELL_SURFACE, locks: {} })).toEqual(buildSpellbook(DRAGON, SPELL_SURFACE));
  });
});

describe('the perch (the `go_perch` row, worded from the manifest alone)', () => {
  const perch = SKILL_BOOK.rows.find((r) => r.name === 'go_perch')!;
  const text = (book: Spellbook): string[] => chapter(book, 'movement').pages.flatMap((p) => p.text);

  it('the flier\'s Movement chapter names go_perch as the book words it, and says it flies up', () => {
    const t = text(buildSpellbook(DRAGON, SPELL_SURFACE));
    const line = t.find((l) => l.startsWith('• `go_perch`'));
    expect(line).toContain(`• \`go_perch\` NAME: ${perch.does}. `);
    expect(line).toMatch(/ flies up to it; NAME is a perch the scene names\.$/);
  });

  it('a fox jumps up; the line is never locked and offers no command (the perch\'s name comes from the scene)', async () => {
    const book = buildSpellbook(await shippedFox(), { ...SPELL_SURFACE, locks: { obs: 'OBS is not connected', chat: 'Streamer.bot is not connected' } });
    const line = text(book).find((l) => l.startsWith('• `go_perch`'));
    expect(line).toMatch(/ jumps up to it; NAME is a perch the scene names\.$/);
    expect(line).toContain(perch.does);
    expect(lines(book).some((l) => l.startsWith('SKILL go_perch'))).toBe(false);
    expect(chapter(book, 'movement').pages.some((p) => p.locked)).toBe(false);
  });
});
