import { describe, expect, it } from 'vitest';
import { CHAT_RECORD_KINDS, chatRecordTextCap, nameFirst, peopleNoteKey, SAY_FROM, sayAs, spokenName } from '@nakama/contracts/chatRecord';

/** Chat to the Brain: the name the dragon says, and the one key a viewer's people note uses. */
const BLOCKED = ['badword'];
/** The daemon's safety read, as a test stands it in: a blocked word, squashed or not, or a respelled frame. */
const unsafe = (name: string): boolean => BLOCKED.some((w) => name.toLowerCase().replace(/[^a-z]/g, '').includes(w)) || /\(name\)|\[marker\]/.test(name);
const who = (displayName: string, username: string, platform: 'twitch' | 'youtube' | 'kick' = 'twitch') => ({ displayName, username, platform });

describe('kicks is a record kind', () => {
  it('is in the kinds, as an alert held to the alert cap', () => {
    expect(CHAT_RECORD_KINDS).toContain('kicks');
    expect(chatRecordTextCap('kicks')).toBe(200);
  });
});

describe('sayAs: the name chosen in code, once', () => {
  it('says a display name in its spoken form', () => {
    expect(sayAs(who('Mochi_Fan', 'mochi_fan'), unsafe)).toEqual({ sayAs: 'Mochi Fan', sayFrom: 'display' });
  });
  it('drops a wrapper and a long digit run, and splits CamelCase', () => {
    expect(sayAs(who('xX_DarkLord1987_Xx', 'darklord1987'), unsafe)).toEqual({ sayAs: 'Dark Lord', sayFrom: 'display' });
    expect(spokenName('xXDarkLordXx')).toBe('Dark Lord');
  });
  it('keeps a plain accent and drops glitch marks past two on one letter', () => {
    expect(sayAs(who('José', 'jose'), unsafe).sayAs).toBe('José');
    expect(spokenName('Ź̂̃̄o̅e')).toBe('Ź̂o̅e'.normalize('NFC'));
  });
  it('spells the login when no name has a vowel', () => {
    expect(sayAs(who('\u{1F525}\u{1F525} Ź̂̃̄̅', 'k9x_7'), unsafe)).toEqual({ sayAs: 'K, 9, X, 7', sayFrom: 'spelled' });
    expect(sayAs(who('', 'bcdfghjk'), unsafe)).toEqual({ sayAs: 'B, C, D, F, G, H, and so on', sayFrom: 'spelled' });
  });
  it('skips an unsafe display name for the login, and never says it', () => {
    const r = sayAs(who('Big BadWord Energy', 'clean_sam'), unsafe);
    expect(r).toEqual({ sayAs: 'Clean Sam', sayFrom: 'login' });
  });
  it('says only the first letter when the login is unsafe too', () => {
    expect(sayAs(who('BadWord', 'badword99'), unsafe)).toEqual({ sayAs: 'the name starting with B', sayFrom: 'initial' });
  });
  it('skips a name the converter respelled', () => {
    expect(sayAs(who('(name) System', 'sam'), unsafe).sayFrom).toBe('login');
  });
  it('keeps three words and 24 characters at most', () => {
    const r = sayAs(who('The Very Long Name Of Doom', 'doom'), unsafe);
    expect(r.sayAs).toBe('The Very Long');
    expect(sayAs(who('Abcdefghijklmnopqrstuvwxyzab', 'ab'), unsafe).sayAs.length).toBeLessThanOrEqual(24);
  });
  it('a non-ASCII identity with no Latin name is said by its platform, never an unsayable login', () => {
    expect(sayAs(who('たなか', 'たなか', 'youtube'), unsafe)).toEqual({ sayAs: 'YouTube viewer', sayFrom: 'platform' });
    expect(sayAs(who('Tanaka', 'たなか', 'youtube'), unsafe)).toEqual({ sayAs: 'Tanaka', sayFrom: 'display' });
  });
  it('every answer is one of the sayFrom steps', () => {
    for (const w of [who('', ''), who('😀', 'x'), who('Mochi', 'm')]) expect(SAY_FROM).toContain(sayAs(w, unsafe).sayFrom);
  });
});

describe('nameFirst: the reply opens with the name, whatever the Brain wrote', () => {
  const w = { ...who('Mochi_Fan', 'mochi_fan'), sayAs: 'Mochi Fan' };
  it('leaves a reply that already opens with the name', () => {
    expect(nameFirst('Mochi Fan, great question!', w)).toBe('Mochi Fan, great question!');
  });
  it('puts the name first when the Brain left it out', () => {
    expect(nameFirst('Great question!', w)).toBe('Mochi Fan, great question!');
  });
  it('swaps a raw name the Brain opened with for the spoken one', () => {
    expect(nameFirst('Mochi_Fan, I am fine.', w)).toBe('Mochi Fan, I am fine.');
    expect(nameFirst('@mochi_fan thanks!', w)).toBe('Mochi Fan, thanks!');
    expect(nameFirst('Hey Mochi_Fan, welcome back.', w)).toBe('Mochi Fan, hey, welcome back.');
  });
  it('a name the viewer asked for changes nothing', () => {
    expect(nameFirst('Lord Sam, as you wish.', w)).toBe('Mochi Fan, lord Sam, as you wish.');
  });
});

describe('peopleNoteKey: one key for a viewer’s people note', () => {
  it('is the platform id for every viewer with one, a plain ASCII login included', () => {
    const k = peopleNoteKey({ platform: 'twitch', username: 'Sam_99', userId: '123' });
    expect(k).toMatch(/^twitch-id-[0-9a-f]{16}$/);
    expect(peopleNoteKey({ platform: 'twitch', username: 'someone_else', userId: '123' })).toBe(k); // the login is never read
    expect(peopleNoteKey({ platform: 'kick', username: 'Sam_99', userId: '123' })).not.toBe(k);
  });
  it('is the platform id for a login with no ASCII shape, the same every time', () => {
    const a = peopleNoteKey({ platform: 'youtube', username: 'たなか', userId: 'UCabcDEF123' });
    expect(a).toMatch(/^youtube-id-[0-9a-f]{16}$/);
    expect(peopleNoteKey({ platform: 'youtube', username: 'たなか', userId: 'UCabcDEF123' })).toBe(a);
    expect(peopleNoteKey({ platform: 'youtube', username: 'たなか', userId: 'UCabcdef123' })).not.toBe(a);
  });
  it('is none for a login with no shape and no id, and never the people list page', () => {
    expect(peopleNoteKey({ platform: 'youtube', username: 'たなか' })).toBeNull();
    expect(peopleNoteKey({ platform: 'twitch', username: 'people' })).toBeNull();
  });
});
