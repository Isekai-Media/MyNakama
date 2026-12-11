/**
 * The energy words (finding 11, the frozen contract on its card): what each energy is FOR on THIS body, in plain words the
 * brain reads in its move registry. They live in the companion's own data (a v2 manifest's `energy`, the v1 card's
 * `behaviour.energy`), never in a shared table, so a fox is never told it "flies often". This module reads the block's
 * shape for both readers, and holds the class rule: a line names only what the body declares to the stage.
 */
import type { CompanionEnergy } from '@nakama/contracts/avatar';
import type { BodyAbilities } from '@nakama/contracts/body';
import type { EnergyWords } from '@nakama/contracts/companion';
import { ENERGIES } from '../../director/directorSpec.ts';

/** The longest line, characters. */
export const ENERGY_WORDS_MAX = 160;
/** A line is a description, never a phrase to say: no quotation mark, no backtick, not the word "say", one line. */
const NOT_PLAIN = /["'`\n\r]|\bsay\b/i;

/** The block's shape, read: the words, or null with the reasons (a malformed block is refused, never defaulted). */
export function readEnergyWords(raw: unknown, path: string): { value: EnergyWords | null; reasons: string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { value: null, reasons: [`${path} is not an object`] };
  const o = raw as Record<string, unknown>, reasons: string[] = [], out = {} as Record<CompanionEnergy, string>;
  for (const k of Object.keys(o)) if (k !== 'note' && !(ENERGIES as readonly string[]).includes(k)) reasons.push(`${path}.${k} is no energy`);
  for (const k of ENERGIES) {
    const v = o[k];
    if (typeof v !== 'string' || !v.trim()) reasons.push(`${path}.${k} is not a line of words`);
    else if (v.length > ENERGY_WORDS_MAX) reasons.push(`${path}.${k} is longer than ${ENERGY_WORDS_MAX} characters`);
    else if (NOT_PLAIN.test(v)) reasons.push(`${path}.${k} is not plain words (no quotation mark, no line break, never a phrase to say)`);
    else out[k] = v;
  }
  return reasons.length ? { value: null, reasons } : { value: Object.freeze(out), reasons: [] };
}

/** The words that name an ability, and the ability each needs (the body's declaration, `@nakama/contracts/body`). */
export const ABILITY_WORDS_IN_TEXT: ReadonlyArray<{ needs: keyof BodyAbilities; words: RegExp }> = [
  { needs: 'fly', words: /\b(fl(y|ies|ying|ight|ights|ew|own)|soar\w*|glid\w*|airborne|aloft|take ?offs?|takes off|in the air)\b/i },
  { needs: 'hover', words: /\bhover\w*/i },
  { needs: 'land', words: /\b(land(s|ing|ed|ings)?|perch\w*)\b/i },
];

/**
 * Where the words name something the body does not declare: one reason per line and ability; [] when they fit.
 * A keyword tripwire, not a proof: it catches the common flight, hover and land words, misses synonyms it does not list.
 */
export function energyWordsFit(words: EnergyWords, body: BodyAbilities): string[] {
  const out: string[] = [];
  for (const k of ENERGIES) for (const { needs, words: re } of ABILITY_WORDS_IN_TEXT) {
    const hit = re.exec(words[k]);
    if (hit && !body[needs]) out.push(`energy ${k} says '${hit[0]}', but the body does not ${needs}`);
  }
  return out;
}
