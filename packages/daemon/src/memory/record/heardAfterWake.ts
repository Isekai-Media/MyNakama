/**
 * THE "HEARD NEAR ITS NAME" READ (D4; formerly "heard after a wake word", design "Nakama wake
 * word — design" §G; the contract is still `HeardAfterWake` in `contracts/src/memory.ts`, route unchanged). A
 * name the mic wrote another way does not wake the companion, so the sentence is saved as a `heard` row. For each of the
 * newest `HEARD_AFTER_WAKE_ROWS_MAX` heard rows, every word within `NEAR_NAME_EDITS` letters of the name of the persona
 * the row was heard for is counted (one letter for a name under 5 letters, so the common words around it stay out), so
 * the "Mic and speakers" panel can show how the mic writes the name and the streamer can add a spelling with one tap.
 * The name itself and the heard-as names already on its list are never listed.
 *
 * Read only: it writes nothing and adds nothing to any list (ruling 7). Words are split exactly as the wake gate splits
 * them (`ui/src/voice/wakeGate.ts` `WORD`), lowercased. The words are saved text: data, which the page draws as text.
 */
import { HEARD_AFTER_WAKE_ROWS_MAX, HEARD_AFTER_WAKE_WORDS_MAX, type HeardAfterWake, type HeardAfterWakeWord } from '@nakama/contracts/memory';
import { heardLineReachesCli, isHeardRow } from '../brainQuery.js';
import { PAGE_MAX, type MemoryReader } from './reader.js';

/** Each persona's wake names by id: its name (display name first) and the heard-as names already on its list. */
export type WakeNames = Readonly<Record<string, { name: string; heardAs: readonly string[] }>>;
/** How many letters off the name a heard word may be and still be listed (design D4: "within 2 edits"). */
export const NEAR_NAME_EDITS = 2;
/** A name under this many letters lists only words one letter off it. */
const SHORT_NAME = 5;

/** A word as the wake gate reads one: letters and digits, with an inner apostrophe. */
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
/** Pages of the record read, newest first, to find the heard rows (200 rows each): the bound on one read's work, as
 *  chat rows are read and passed over. 10,000 rows is about five hours of a busy chat. */
const HEARD_AFTER_WAKE_SCAN_PAGES = 50;
/** A "word" longer than this is no name the mic wrote; it is not listed. */
const WORD_MAX_CHARS = 40;

const words = (text: string): string[] => [...text.matchAll(WORD)].map((m) => m[0].toLowerCase());

function edits(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** The newest heard rows, newest first, at most `HEARD_AFTER_WAKE_ROWS_MAX`, inside the scan's bound. A row that fails the
 *  chat tripwire (`heardLineReachesCli`) is not one of them. */
function newestHeard(source: Pick<MemoryReader, 'since' | 'newestId'>): Array<{ ts: number; text: string; personaId: string | null }> {
  const found: Array<{ ts: number; text: string; personaId: string | null }> = [];
  let top = source.newestId();
  for (let page = 0; page < HEARD_AFTER_WAKE_SCAN_PAGES && top > 0 && found.length < HEARD_AFTER_WAKE_ROWS_MAX; page++) {
    const from = Math.max(0, top - PAGE_MAX);
    const rows = source.since(from, PAGE_MAX);
    for (let i = rows.length - 1; i >= 0 && found.length < HEARD_AFTER_WAKE_ROWS_MAX; i--) {
      const row = rows[i]!;
      if (row.id <= top && isHeardRow(row) && heardLineReachesCli(row.text)) found.push({ ts: row.ts, text: row.text, personaId: row.personaId });
    }
    top = from;
  }
  return found;
}

/** One persona's near test: the name's words joined, and the words never listed (the name and its heard-as names). */
function nearTest(entry: WakeNames[string]): ((word: string) => boolean) | null {
  const name = words(entry.name).join(' ');
  if (!name) return null;
  const max = name.length < SHORT_NAME ? 1 : NEAR_NAME_EDITS;
  const known = new Set([name, ...entry.heardAs.map((h) => words(h).join(' '))]);
  return (word) => !known.has(word) && Math.abs(word.length - name.length) <= max && edits(word, name) <= max;
}

/** The read itself: the newest heard rows, and the words in them near the name of the persona each was heard for, most
 *  heard first, then by word. A row of a persona with no known name lists nothing. */
export function heardAfterWake(source: Pick<MemoryReader, 'since' | 'newestId'>, names: WakeNames = {}): HeardAfterWake {
  const rows = newestHeard(source);
  const tests = new Map<string, ((word: string) => boolean) | null>();
  const counted = new Map<string, HeardAfterWakeWord>();
  for (const row of rows) {
    const id = row.personaId ?? '';
    if (!tests.has(id)) tests.set(id, names[id] ? nearTest(names[id]!) : null);
    const near = tests.get(id);
    if (!near) continue;
    for (const raw of words(row.text)) {
      const word = raw.replace(/['’]s$/u, '');
      if (!word || word.length > WORD_MAX_CHARS || !near(word)) continue;
      const seen = counted.get(word);
      if (seen) { seen.count++; seen.lastAt = Math.max(seen.lastAt, row.ts); } else counted.set(word, { word, count: 1, lastAt: row.ts });
    }
  }
  const list = [...counted.values()].sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0));
  return { v: 1, rows: rows.length, words: list.slice(0, HEARD_AFTER_WAKE_WORDS_MAX) };
}

/** The names the read needs, from the persona list and the stored heard-as lists: the display name, else the name. */
export function wakeNamesOf(personas: ReadonlyArray<{ id: string; name: string; displayName?: string }>, heardAs?: Readonly<Record<string, readonly string[]>>): WakeNames {
  return Object.fromEntries(personas.map((p) => [p.id, { name: p.displayName || p.name, heardAs: heardAs?.[p.id] ?? [] }]));
}
