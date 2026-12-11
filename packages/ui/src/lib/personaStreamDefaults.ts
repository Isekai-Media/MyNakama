/**
 * The Stream tab's defaults and examples, built from the persona's own name (ruling 7): nothing here
 * belongs to anyone's own persona. Mentions default to `@<name>`; the keyword examples are `@<name>`, `<name>` and
 * `hey <name>` (the AI reads all of chat, so a plain name works too). With no name yet, "your persona".
 */
import { seededMentions } from '@nakama/contracts/personas';

/** What a placeholder says when the persona has no name yet. */
export const NO_NAME = 'your persona';

/** The persona's name as typed, trimmed; null when there is none. */
export function personaName(name: string | undefined | null): string | null {
  const n = (name ?? '').trim();
  return n.length > 0 ? n : null;
}

/** The name a placeholder or hint uses. */
export function nameOrDefault(name: string | undefined | null): string {
  return personaName(name) ?? NO_NAME;
}

/** The mention triggers a new persona starts with: the contracts seeding rule's `@<name>` form (one rule, the one a
 *  rename follows). */
export function defaultMentions(name: string | undefined | null): string[] {
  return seededMentions(personaName(name), 'at');
}

/** The three keyword examples, with and without the @. */
export function keywordExamples(name: string | undefined | null): [string, string, string] {
  const n = nameOrDefault(name);
  return [`@${n}`, n, `hey ${n}`];
}

/** A Streamer.bot action name that routes each platform to its own action, for the hint. */
export function replyActionExample(name: string | undefined | null): string {
  return `${nameOrDefault(name)} Reply {Platform}`;
}
