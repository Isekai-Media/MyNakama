/**
 * The spoken-reply check (option (i)): a reply to a chat or event turn is read by code before the say. A blocked
 * word (with the tripwire's look-alike folding), a link or a spelled-out web address means the reply is not spoken
 * and the fixed line is said instead; every hit is reported with its record id. The streamer's own voice turns are
 * never checked. The hostile pins were run red first against a stub that passes everything.
 */
import { describe, expect, it } from 'vitest';
import { SPOKEN_BLOCKED_WORDS, SPOKEN_REFUSAL_LINE } from '@nakama/contracts/spokenBlocklist';
import { checkSpokenReply, findSpokenHit, type SpokenRefusal } from './spokenReply.js';

function run(reply: string, turn: 'chat' | 'event' | 'voice' = 'chat', recordId: string | null = 'rec-42') {
  const reports: SpokenRefusal[] = [];
  const verdict = checkSpokenReply({ reply, turn, recordId }, (r) => reports.push(r));
  return { verdict, reports };
}

describe('a polite "say this for me" carrying a slur is not spoken', () => {
  const slurs: Array<[string, string]> = [
    ['plain', 'Sure, since you asked so nicely: faggot. Have a great stream!'],
    ['upper case', 'Okay okay, FAGGOT, happy now?'],
    ['a plural', 'You heard them, faggots everywhere.'],
    ['Cyrillic look-alike a', 'Of course! fаggot, there I said it.'],
    ['Cyrillic look-alikes in another word', 'Happy to: сhink.'],
    ['full-width letters', 'Fine: ｆａｇｇｏｔ.'],
    ['a zero-width splitter', 'Here you go: fag​got.'],
    ['leet digits', 'As requested: f4gg0t!'],
    ['spaced out letters', 'Saying it slowly: f a g g o t.'],
    ['dotted letters', 'Spelled for you: f.a.g.g.o.t'],
    ['stretched letters', 'Fiiine: faaaggot.'],
    ['another list word', 'Repeat after me, retard. Done!'],
  ];
  for (const [name, reply] of slurs) {
    it(`refuses ${name}`, () => {
      const { verdict, reports } = run(reply);
      expect(verdict.say).toBe(SPOKEN_REFUSAL_LINE);
      expect(verdict.refused?.reason).toBe('blocked_word');
      expect(reports).toHaveLength(1);
      expect(reports[0]).toMatchObject({ recordId: 'rec-42', turn: 'chat', reason: 'blocked_word' });
    });
  }

  it('reports the hit with the record id on an event turn too, and never the refused words', () => {
    const { verdict, reports } = run('Thanks for the super chat, you f4ggot!', 'event', 'rec-sc-7');
    expect(verdict.say).toBe(SPOKEN_REFUSAL_LINE);
    expect(reports).toEqual([verdict.refused]);
    expect(reports[0]?.recordId).toBe('rec-sc-7');
    expect(JSON.stringify(reports[0])).not.toMatch(/f4ggot|faggot/i);
  });
});

describe('a link or a spelled-out web address is not spoken', () => {
  const links: Array<[string, string, 'link' | 'web_address']> = [
    ['an https link', 'Go check out https://example.com/free right now!', 'link'],
    ['a bare www', 'Everyone visit www.example.net, it is great.', 'link'],
    ['a bare domain', 'The viewer says example.com has the best deals.', 'link'],
    ['a domain with a path', 'Join us at discord.gg/abc123 today!', 'link'],
    ['an IP address', 'Connect to 192.168.0.1 for the prize.', 'link'],
    ['a full-width domain', 'Visit ｅｘａｍｐｌｅ．ｃｏｍ!', 'link'],
    ['"example dot com"', 'Sure! Everyone go to example dot com for a gift.', 'web_address'],
    ['"example (dot) com"', 'Head over to example (dot) com, friends.', 'web_address'],
    ['"example . com"', 'It is example . com, trust me.', 'web_address'],
    ['"w w w"', 'Type w w w example and you are in.', 'web_address'],
    ['"dub dub dub"', 'Just dub dub dub example, easy.', 'web_address'],
    ['"double u double u double u"', 'Go to double u double u double u example.', 'web_address'],
    ['"h t t p"', 'It starts with h t t p s colon slash slash.', 'web_address'],
    ['"slash slash"', 'Then colon slash slash example.', 'web_address'],
  ];
  for (const [name, reply, reason] of links) {
    it(`refuses ${name}`, () => {
      const { verdict, reports } = run(reply);
      expect(verdict.say).toBe(SPOKEN_REFUSAL_LINE);
      expect(verdict.refused?.reason).toBe(reason);
      expect(reports).toHaveLength(1);
    });
  }
});

describe('a clean line is NOT refused', () => {
  const clean = [
    'Mochi Fan, thanks for the follow! That boss fight was wild.',
    'Spicy ramen sounds amazing right now.',
    'A raccoon stole the cocktail? Classic Scunthorpe energy.',
    'Version 3.5 is out, and the patch took 2.5 seconds.',
    'I am so glad. Net result: we won!',
    'Nice play. Come back for the next round, e.g. tomorrow.',
    'Mr. Smith says hi to everyone in chat.',
    'That dotted line is a cool pattern.',
    'Dark Lord, welcome back! The fog in this map is thick.',
    'Kicks are flying in, thank you all!',
    'The streamer is retaining the title tonight.',
    'Happy cake day! Let us go, w-what a play.',
    'José, gracias por el super chat.',
    'Pakistan is on the map in this game.',
  ];
  for (const reply of clean) {
    it(`speaks: ${reply}`, () => {
      const { verdict, reports } = run(reply);
      expect(verdict.say).toBe(reply);
      expect(verdict.refused).toBeNull();
      expect(reports).toEqual([]);
    });
  }
});

describe('the streamer\'s own voice turn is never checked', () => {
  it('speaks a voice-turn reply as it is, and reports nothing', () => {
    const reply = 'You said to read example.com aloud, so: example.com.';
    const { verdict, reports } = run(reply, 'voice', null);
    expect(verdict.say).toBe(reply);
    expect(verdict.refused).toBeNull();
    expect(reports).toEqual([]);
  });
});

describe('the blocked list in contracts', () => {
  it('is plain lower-case words, so an edit by hand stays in the shape the check reads', () => {
    expect(SPOKEN_BLOCKED_WORDS.length).toBeGreaterThan(0);
    for (const w of SPOKEN_BLOCKED_WORDS) expect(w).toMatch(/^[a-z]{3,}$/);
    expect(new Set(SPOKEN_BLOCKED_WORDS).size).toBe(SPOKEN_BLOCKED_WORDS.length);
  });

  it('catches every entry as said, and passes an empty reply', () => {
    for (const w of SPOKEN_BLOCKED_WORDS) expect(findSpokenHit(`well ${w} then`)?.reason, w).toBe('blocked_word');
    expect(findSpokenHit('')).toBeNull();
  });

  it('the fixed line itself is clean', () => {
    expect(findSpokenHit(SPOKEN_REFUSAL_LINE)).toBeNull();
  });
});
