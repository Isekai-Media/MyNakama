/**
 * THE COMPANION SHEET: what the companion in use
 * IS, read from its own installed `companion.json` and never from a hand-written list. Its name and kind, whether it
 * flies (`locomotion.flight`), the moves its package offers the brain (`brain.clips`), and the dances it plays by
 * itself on each kind of stream alert (`alerts.reactions`, and `alerts.air` for a flier), and what each listed dance
 * looks like (`looks:`, the first clause of its clip `note`). The self brief carries these
 * lines as one fence (`avatar/body.ts`), so the brief changes with the companion: a new choice is a new sheet, and the
 * session is sent the brief again because its words changed (`avatar/sentBlocks.ts`).
 *
 * THE SOURCE IS FIXED, and it is the body's portrait's own read (`avatar/species/portrait.ts` `BodyPortrait`, `sheetOf`): one
 * resolved manifest per refresh gives the look, the kind and this sheet together, so one swap changes the brief once.
 * A manifest is a file off a disk: every name is kept only in the move-name shape, every phrase is cleaned like socket
 * text, and every list is bounded. A line is bounded at whole names (`SHEET_LINE_MAX_CHARS`): moves past it go on a
 * further line, never cut, so the sheet never names a move the companion does not have.
 *
 * The sheet tells; it never moves anything. A move still goes through the body's one door against the renderer's
 * registry, which is built from the same `brain.clips` (`ui/src/avatar/stage/v2/v2Commands.ts`).
 */
import { MOVE_NAME } from '@nakama/contracts/body';
import { companionCanFly } from '@nakama/contracts/companion';
import { SPELLBOOK_CHAPTERS, SPELLBOOK_ROUTE } from '@nakama/contracts/spellbook';
import { BODY_LIST_MAX, SHEET_LINE_MAX_CHARS, plain } from '../avatar/body.js';
import type { InstalledCompanion } from '../avatar/species/companions.js';

/** Alert kinds kept, and dances kept per kind: a package names five kinds today, five dances each. */
export const SHEET_ALERT_KINDS_MAX = 8;
export const SHEET_DANCES_MAX = 8;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const aName = (v: unknown): v is string => typeof v === 'string' && MOVE_NAME.test(v);

/** The names a manifest's clip list holds: an offered move or a dance must be one of them. */
function clipNames(manifest: Record<string, unknown>): Set<string> {
  const clips = Array.isArray(manifest.clips) ? manifest.clips : [];
  return new Set(clips.map((c) => (isObj(c) ? c.name : undefined)).filter(aName));
}

/** `brain.clips` as the package offers them: names of real clips, each once, bounded; their `does` is the registry's. */
function offered(manifest: Record<string, unknown>, known: ReadonlySet<string>): string[] {
  const list = isObj(manifest.brain) && Array.isArray(manifest.brain.clips) ? manifest.brain.clips : [];
  const out: string[] = [];
  for (const entry of list) {
    const name = isObj(entry) ? entry.clip : undefined;
    if (aName(name) && known.has(name) && !out.includes(name)) out.push(name);
    if (out.length >= BODY_LIST_MAX) break;
  }
  return out;
}

/** One alert table (`reactions` or `air`): `kind: dance, dance` per event kind, a single name being one dance. */
function dances(table: unknown, known: ReadonlySet<string>): Array<[string, string[]]> {
  if (!isObj(table)) return [];
  const out: Array<[string, string[]]> = [];
  for (const [kind, value] of Object.entries(table)) {
    if (out.length >= SHEET_ALERT_KINDS_MAX) break;
    if (!MOVE_NAME.test(kind)) continue;
    const names = (Array.isArray(value) ? value : [value]).filter((n): n is string => aName(n) && known.has(n));
    const kept = [...new Set(names)].slice(0, SHEET_DANCES_MAX);
    if (kept.length) out.push([kind, kept]);
  }
  return out;
}

/**
 * What a dance looks like, in a few words: the FIRST CLAUSE of its clip `note` (criterion 3; the
 * whole note would cost about 5 KB on every brief). A heading before a colon ("Thunder bounce: …") is dropped when the
 * colon comes before the first sentence end. The clause ends at the first comma, semicolon, sentence end (a `.`, `?` or
 * `!` followed by a space or the end, so "1.5" stays whole) or dash set off by spaces or an en/em dash (so "thank-you" stays whole).
 * It is cleaned like socket text (`plain`) and bounded at a whole word to `SHEET_LOOK_MAX_CHARS`. No note, no words.
 */
export const SHEET_LOOK_MAX_CHARS = 160;
const SENTENCE_END = /[.?!](?=\s|$)/;
const CLAUSE_END = /[,;]|[.?!](?=\s|$)|\s-\s|[–—]/;

export function firstClause(note: unknown): string {
  if (typeof note !== 'string') return '';
  const colon = note.indexOf(':'), stop = note.search(SENTENCE_END);
  const body = colon >= 0 && (stop < 0 || colon < stop) ? note.slice(colon + 1) : note;
  const end = body.search(CLAUSE_END);
  const clause = plain(end < 0 ? body : body.slice(0, end), Number.POSITIVE_INFINITY);
  if (clause.length <= SHEET_LOOK_MAX_CHARS) return clause;
  const whole = clause.slice(0, SHEET_LOOK_MAX_CHARS + 1).replace(/\s+\S*$/, '');
  return whole || clause.slice(0, SHEET_LOOK_MAX_CHARS);
}

/** `<dance> is <words>` for each listed dance whose note has words, each dance once, in the order the alerts list them. */
function looks(manifest: Record<string, unknown>, tables: ReadonlyArray<Array<[string, string[]]>>): string[] {
  const notes = new Map<string, unknown>();
  for (const c of Array.isArray(manifest.clips) ? manifest.clips : []) if (isObj(c) && aName(c.name) && !notes.has(c.name)) notes.set(c.name, c.note);
  const out: string[] = [], seen = new Set<string>();
  for (const [, names] of tables.flat()) {
    for (const name of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      const words = firstClause(notes.get(name));
      if (words) out.push(`${name} is ${words}`);
    }
  }
  return out;
}

/**
 * Entries as lines of `head` and then `more`, each line at most `SHEET_LINE_MAX_CHARS`, broken only between entries.
 * A name is at most 40 characters (`MOVE_NAME`) and a looks entry at most a name, " is " and `SHEET_LOOK_MAX_CHARS`,
 * so every entry fits a line of its own and none is ever dropped or cut.
 */
export function packNames(head: string, more: string, names: readonly string[]): string[] {
  const out: string[] = [];
  let line = '';
  for (const name of names) {
    const next = line ? `${line}, ${name}` : `${out.length ? more : head}${name}`;
    if (line && next.length > SHEET_LINE_MAX_CHARS) { out.push(line); line = `${more}${name}`; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

export const SHEET_MOVES_HEAD = 'moves it offers by name: ';
export const SHEET_MOVES_MORE = 'more moves it offers by name: ';
export const SHEET_LOOKS_HEAD = 'looks: ';

/**
 * Where the companion's whole Spellbook is: served by Nakama at `SPELLBOOK_ROUTE`, built
 * from this same manifest and the skill book, never stored. Two short lines, the route and the chapters, so the brief
 * carries the pointer and never the book.
 */
export const SHEET_SPELLBOOK_LINES: readonly string[] = [
  `spellbook: your whole book of commands, with the exact line for each, is served by Nakama at GET ${SPELLBOOK_ROUTE}`,
  `spellbook chapters: ${SPELLBOOK_CHAPTERS.map((c) => c.title).join(', ')}`,
];

/** The sheet's lines for one installed companion, from its manifest alone. */
export function companionSheetLines(c: InstalledCompanion): string[] {
  const m = c.manifest;
  const known = clipNames(m);
  const kind = plain(c.info.kind ?? '');
  const flies = companionCanFly(m);
  const moves = offered(m, known);
  const alerts = isObj(m.alerts) ? m.alerts : {};
  const ground = dances(alerts.reactions, known), air = flies ? dances(alerts.air, known) : [];
  return [
    `companion: ${plain(c.info.name)}${kind ? `, a ${kind}` : ''}`,
    flies ? 'flies: yes, it can take off, hover, fly and land' : 'flies: no, it stays on the ground',
    ...packNames(SHEET_MOVES_HEAD, SHEET_MOVES_MORE, moves),
    ...ground.map(([event, names]) => `alert ${event}: ${names.join(', ')}`),
    ...air.map(([event, names]) => `alert ${event} in the air: ${names.join(', ')}`),
    ...packNames(SHEET_LOOKS_HEAD, SHEET_LOOKS_HEAD, looks(m, [ground, air])),
    ...SHEET_SPELLBOOK_LINES,
  ];
}
