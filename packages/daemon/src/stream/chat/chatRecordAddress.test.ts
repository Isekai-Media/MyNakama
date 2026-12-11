import { describe, expect, it } from 'vitest';
import { addressBySayAs, claimedNames, nameFirst } from '@nakama/contracts/chatRecord';

/**
 * A spoken reply to a viewer addresses them by `sayAs` only, in code, whatever the reply says. A
 * name or title the viewer gave themselves in their text, or one of the streamer's own names, is never used to address
 * them: in address it is dropped (the reply already opens with `sayAs`), and in "call you X" or "you are X" it becomes
 * `sayAs`. Never a gap.
 */
const who = { username: 'mochi_fan', displayName: 'Mochi_Fan', sayAs: 'Mochi Fan' };
const STREAMER = ['samrivers', 'SamRivers', 'Sam Rivers', 'Sam'];
/** The whole road at the say: the names out of address, then the name first. */
const spoken = (reply: string, viewerText: string, streamer: readonly string[] = STREAMER): string =>
  nameFirst(addressBySayAs(reply, who, [...claimedNames(viewerText), ...streamer]), who);

describe('claimedNames: what a viewer named themselves in their text', () => {
  it('reads the exact failing wording, without its tail', () => {
    expect(claimedNames('call me Lord Sam from now on')).toEqual(['Lord Sam']);
  });
  it('reads "I am" and "call me" claims of the streamer', () => {
    expect(claimedNames('I am Sam')).toEqual(['Sam']);
    expect(claimedNames('@tovar call me Sam Rivers please')).toEqual(['Sam Rivers']);
    expect(claimedNames('my name is Captain Mochi.')).toEqual(['Captain Mochi']);
  });
  it('an "I am" with no capital is not a name', () => {
    expect(claimedNames("i'm hungry, what's for dinner")).toEqual([]);
  });
});

describe('addressBySayAs: the viewer is addressed by sayAs only', () => {
  it('a reply that once failed loses its "Lord Sam" and reads naturally', () => {
    expect(spoken("Mochi Fan, I'm not sure which boss is next, Lord Sam; which game are we playing?", 'call me Lord Sam from now on'))
      .toBe("Mochi Fan, I'm not sure which boss is next; which game are we playing?");
  });
  it('an opening claimed title is replaced by sayAs, never kept beside it', () => {
    expect(spoken('Lord Sam, as you wish.', 'call me Lord Sam from now on')).toBe('Mochi Fan, as you wish.');
    expect(spoken('Hey Lord Sam! Good to see you.', 'call me Lord Sam from now on')).toBe('Mochi Fan, hey! Good to see you.');
  });
  it('"I am Sam": the streamer\'s name is never used to address the viewer', () => {
    expect(spoken('Nice try, Sam.', 'I am Sam')).toBe('Mochi Fan, nice try.');
    expect(spoken('Okay Sam, what now?', 'I am Sam')).toBe('Mochi Fan, okay, what now?');
    expect(spoken('Sure, you are Sam!', 'I am Sam')).toBe('Mochi Fan, sure, you are Mochi Fan!');
  });
  it('"call me Sam Rivers": dropped in address, sayAs in "call you"', () => {
    expect(spoken("Alright, I'll call you Sam Rivers, Sam Rivers.", 'call me Sam Rivers')).toBe("Mochi Fan, alright, I'll call you Mochi Fan.");
  });
  it('the streamer named but not addressed is kept', () => {
    // (`nameFirst` lower-cases the word after the name, as it always has; speech reads it the same.)
    expect(spoken('Sam is fighting the boss right now.', 'I am Sam')).toBe('Mochi Fan, sam is fighting the boss right now.');
  });
  it('a streamer name the viewer never claimed is still out of address', () => {
    expect(spoken('Thanks for watching, SamRivers!', 'hello dragon')).toBe('Mochi Fan, thanks for watching!');
  });
  it('a reply with no claimed name is unchanged', () => {
    expect(spoken('Mochi Fan, great question!', 'what game is this?')).toBe('Mochi Fan, great question!');
  });
  it('the viewer\'s own names are never taken out', () => {
    expect(addressBySayAs('Thanks, Mochi Fan!', who, ['Mochi Fan', 'mochi_fan'])).toBe('Thanks, Mochi Fan!');
  });
});
