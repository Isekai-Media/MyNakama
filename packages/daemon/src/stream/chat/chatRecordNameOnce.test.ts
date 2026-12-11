/**
 * The name is said once (a replay once said "viewer a, sorry, viewer a, I don't read
 * links…"). `nameFirst` (contracts `chatRecord.ts`) puts `sayAs` first when the reply does not address the viewer, but a
 * reply that already addresses them by name ("Sorry, viewer a, …", "Thanks, Mochi Fan!") is said as it is, the name
 * swapped for `sayAs` where the Brain used a raw form. Holds for a link refusal, the one Brain reply to a viewer
 * since the Chat CLI became the one chat road.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../core/logger.js', () => { const l = { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} }; return { logger: { ...l, child: () => l } }; });

import { nameFirst } from '@nakama/contracts/chatRecord';
import { LinkRefusalTurn } from './linkRefusal.js';
import { whoFromChat } from './safeConverter.js';
import { linkRefusalFact } from './linkStrikes.js';
import type { LinkRefusal } from './dispatcher.js';

const w = { username: 'mochi_fan', displayName: 'Mochi_Fan', sayAs: 'Mochi Fan' };
const times = (text: string, name: string): number => text.toLowerCase().split(name.toLowerCase()).length - 1;

describe('nameFirst: a reply that already addresses the viewer is not given the name again (red first)', () => {
  it('the replay: "Sorry, viewer a, …" is said with the name once', () => {
    const viewerA = { username: 'viewer_a', displayName: 'viewer a', sayAs: 'viewer a' };
    expect(nameFirst("Sorry, viewer a, I don't read links.", viewerA)).toBe("Sorry, viewer a, I don't read links.");
  });

  it('an address by name after an opening word, or at the end, is kept where it is', () => {
    expect(nameFirst("Sorry, Mochi Fan, I don't read links.", w)).toBe("Sorry, Mochi Fan, I don't read links.");
    expect(nameFirst('Thanks for the follow, Mochi Fan!', w)).toBe('Thanks for the follow, Mochi Fan!');
    expect(nameFirst('Good question, Mochi Fan. The boss is next.', w)).toBe('Good question, Mochi Fan. The boss is next.');
    expect(nameFirst('No links here; Mochi Fan, keep it in words.', w)).toBe('No links here; Mochi Fan, keep it in words.');
  });

  it('a raw form of the name in the address becomes the spoken one, in place', () => {
    expect(nameFirst("Sorry, Mochi_Fan, I don't read links.", w)).toBe("Sorry, Mochi Fan, I don't read links.");
    expect(nameFirst('Nice try, @mochi_fan!', w)).toBe('Nice try, Mochi Fan!');
  });

  it('the name not in address still goes first, as before', () => {
    expect(nameFirst('Great question!', w)).toBe('Mochi Fan, great question!');
    expect(nameFirst('Sure, you are Mochi Fan!', w)).toBe('Mochi Fan, sure, you are Mochi Fan!');
    expect(nameFirst('Mochi Fans are the best.', w)).toBe('Mochi Fan, mochi Fans are the best.');
  });
});

describe('the name once on the link refusal', () => {
  it('a link refusal (`LinkRefusalTurn.linkRefused`) says the name once', async () => {
    const who = whoFromChat({ username: 'viewer_a', displayName: 'viewer a', platform: 'twitch', userId: 'u-a' });
    const say = vi.fn((text: string) => text);
    const brain = new LinkRefusalTurn({
      say: say as never,
      linkTurn: async () => ({ ok: true, reply: `Sorry, ${who.sayAs}, I don't read links.`, trigger: 'event' } as never),
    });
    const refusal: LinkRefusal = {
      chatId: 'c1', platform: 'twitch', userId: 'u-a', username: 'viewer_a', displayName: 'viewer a', who, at: 1, count: 1, step: 'no', fact: linkRefusalFact('no'),
    };
    const said = await brain.linkRefused('p', refusal);
    expect(said).toBe(`Sorry, ${who.sayAs}, I don't read links.`);
    expect(times(said!, who.sayAs)).toBe(1);
  });
});
