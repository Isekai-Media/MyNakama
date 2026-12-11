/** The one seeding rule for a persona's chat mentions, and how a rename moves them, so the
 *  companion answers to its new name in chat. */
import { describe, expect, it } from 'vitest';
import { defaultPersonaConfig, mentionsAfterRename, seededMentions } from '@nakama/contracts/personas';

const cooldowns = { perPersonaSeconds: 30, perChatterSeconds: 0, globalCapPerHour: 20 };
type Named = { id: string; name: string; displayName: string; filters: { respondToMentions: string[] } };
const persona = (respondToMentions: string[], name = 'Wren', displayName = name): Named =>
  ({ id: 'wren', name, displayName, filters: { respondToMentions } });

describe('seededMentions', () => {
  it('builds both seed forms from one name, and nothing from no name', () => {
    expect(seededMentions('DragyBot', 'at-and-plain')).toEqual(['@DragyBot', 'DragyBot']);
    expect(seededMentions('DragyBot', 'at')).toEqual(['@DragyBot']);
    expect(seededMentions('  ', 'at')).toEqual([]);
  });

  it('is the rule the contract seeds a new persona with', () => {
    expect(defaultPersonaConfig('wren', 'Wren', { cooldowns }).filters.respondToMentions).toEqual(seededMentions('wren', 'at-and-plain'));
  });
});

describe('mentionsAfterRename', () => {
  it('moves the contract seed (from the id) to the new shown name', () => {
    expect(mentionsAfterRename(persona(['@wren', 'wren']), persona(['@wren', 'wren'], 'Wren', 'DragyBot'))).toEqual(['@DragyBot', 'DragyBot']);
  });

  it('moves the wizard seed (from the typed name) to the new shown name, in its own form', () => {
    expect(mentionsAfterRename(persona(['@Wren']), persona(['@Wren'], 'DragyBot'))).toEqual(['@DragyBot']);
  });

  it('reads a seed the way the chat filter does: any letter case, any order', () => {
    expect(mentionsAfterRename(persona(['WREN', '@Wren']), persona(['WREN', '@Wren'], 'DragyBot'))).toEqual(['@DragyBot', 'DragyBot']);
  });

  it('follows the shown name (displayName first), and moves nothing when only the internal name changed', () => {
    expect(mentionsAfterRename(persona(['@wren', 'wren']), persona(['@wren', 'wren'], 'Internal', 'Wren'))).toBeNull();
  });

  it('leaves a typed list whole, even half seeded', () => {
    expect(mentionsAfterRename(persona(['@wren', 'wren', '@dragon']), persona(['@wren', 'wren', '@dragon'], 'DragyBot'))).toBeNull();
    expect(mentionsAfterRename(persona(['@dragon']), persona(['@dragon'], 'DragyBot'))).toBeNull();
    expect(mentionsAfterRename(persona([]), persona([], 'DragyBot'))).toBeNull();
  });

  it('keeps a list the user changed in the same save', () => {
    expect(mentionsAfterRename(persona(['@wren', 'wren']), persona(['@wren'], 'DragyBot'))).toBeNull();
  });

  it('moves nothing when the shown name did not change, or is empty after the save', () => {
    expect(mentionsAfterRename(persona(['@wren', 'wren']), persona(['@wren', 'wren']))).toBeNull();
    expect(mentionsAfterRename(persona(['@wren', 'wren']), persona(['@wren', 'wren'], '', ''))).toBeNull();
  });
});
