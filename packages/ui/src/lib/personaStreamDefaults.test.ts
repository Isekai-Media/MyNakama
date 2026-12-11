/** The Stream tab's defaults come from the persona's own name (ruling 7). */
import { expect, it } from 'vitest';
import { NO_NAME, defaultMentions, keywordExamples, nameOrDefault, personaName, replyActionExample } from './personaStreamDefaults.ts';

it('mentions default to @<name>; no name, no mention', () => {
  expect(defaultMentions(' Sable ')).toEqual(['@Sable']);
  expect(defaultMentions('')).toEqual([]);
  expect(personaName('   ')).toBeNull();
});

it('three keyword examples, with and without the @', () => {
  expect(keywordExamples('Sable')).toEqual(['@Sable', 'Sable', 'hey Sable']);
  expect(keywordExamples(undefined)).toEqual([`@${NO_NAME}`, NO_NAME, `hey ${NO_NAME}`]);
});

it('placeholders say "your persona" until there is a name', () => {
  expect(nameOrDefault(null)).toBe('your persona');
  expect(replyActionExample('Sable')).toBe('Sable Reply {Platform}');
  expect(replyActionExample('')).toBe('your persona Reply {Platform}');
});
