/**
 * The wake gate by NAME (design D2/D4/D6, ruling 2026-12-02): the active
 * persona's name, or one of its heard-as names, anywhere in a final wakes it. The wake words and the general names
 * are retired. The speech prototype's buffer rules (a stable word keeps its first time, only a final wakes, a wake
 * consumes the buffer, a 30 s context) are kept from its wake word.
 */
import { describe, expect, it } from 'vitest';
import { FUSED_GREETING, NAME_LEAD_WORDS, NEAR_MATCH, WAKE_CONTEXT_MS, WakeGate, endsWithCancel, soundsAlike, wakeWordOf, type WakeGateConfig, type WakeResult } from './wakeGate.ts';
import * as gateModule from './wakeGate.ts';

const DRAGGY: WakeGateConfig = { name: 'Draggy' };
const gate = (config: WakeGateConfig = DRAGGY) => new WakeGate(config);
const final = (g: WakeGate, id: number, text: string, at: number): WakeResult => g.update({ id, text, at, final: true });
const once = (text: string, config: WakeGateConfig = DRAGGY) => final(gate(config), 1, text, 0);
const woke = (r: WakeResult) => {
  expect(r.kind).toBe('wake');
  return r as Extract<WakeResult, { kind: 'wake' }>;
};

describe('the name anywhere in the sentence (D2)', () => {
  it('wakes at the start, in the middle and at the end; the ask is the WHOLE sentence', () => {
    for (const text of ['Draggy, fly up.', 'Okay so Draggy what is the date?', 'that was a good one, Draggy', 'Hey Draggy, fly up.']) {
      expect(woke(once(text)).ask, text).toBe(text);
    }
  });

  it('PIN (22:41): his two missed lines wake by name, mid-sentence and bare', () => {
    expect(woke(once("Let's go hey Draggy go to sleep")).ask).toBe("Let's go hey Draggy go to sleep");
    expect(woke(once('Draggy go to sleep')).ask).toBe('Draggy go to sleep');
  });

  it('a name said ABOUT it to viewers wakes it too (D5)', () => {
    for (const text of ['I keep telling chat that Draggy is the best dragon.', "Draggy's tail is on fire", 'so this is draggy']) {
      expect(once(text).kind, text).toBe('wake');
    }
  });

  it('whole words only, any case', () => {
    for (const text of ['Draggyland is open', 'the draggyness of it', 'a dragon flew by']) expect(once(text).kind, text).toBe('none');
    expect(once('DRAGGY! look').kind).toBe('wake');
  });

  it('a name of two words led by a title wakes it only whole (the first-word guard)', () => {
    expect(once('so Lord Draggy, fly up.', { name: 'Lord Draggy' }).kind).toBe('wake');
    expect(once('Lord, fly up.', { name: 'Lord Draggy' }).kind).toBe('none');
  });

  it('the earlier sentences of the last 30 s are the context; the named sentence is the ask', () => {
    const g = gate();
    final(g, 1, 'this one is too old.', 0);
    final(g, 2, 'We need the blue door.', 15_000);
    const turn = woke(final(g, 3, 'Okay Draggy, which key opens it?', 40_000));
    expect(turn.context).toBe('We need the blue door.');
    expect(turn.ask).toBe('Okay Draggy, which key opens it?');
    expect(turn.name).toBe('draggy');
    expect(turn.at).toBe(40_000);
  });

  it('a long thought: words of the same thought that aged past 30 s are dropped from neither ask nor context', () => {
    const g = gate();
    final(g, 1, 'Useful background.', 0);
    g.update({ id: 2, text: 'Here is a long', at: 10_000 });
    const turn = woke(final(g, 2, 'Here is a long question for you Draggy.', 50_000));
    expect(turn.ask).toBe('Here is a long question for you Draggy.');
    expect(turn.context).toBe('Useful background.');
  });
});

describe('the retired words (D6, 2026-12-02)', () => {
  it('the wake words and the general names are gone: "hey agent", "yo bot", "he bought what" do not wake Draggy', () => {
    for (const text of ['Hey agent, fly up.', 'yo bot what time is it', 'He bought what?', 'Agent go to sleep', 'wake up, listen']) {
      expect(once(text).kind, text).toBe('none');
    }
    expect('WAKE_WORDS' in gateModule).toBe(false);
    expect('GENERAL_NAMES' in gateModule).toBe(false);
    expect('GENERAL_NEAR' in gateModule).toBe(false);
  });

  it('a persona NAMED Agent wakes on "agent", like any name', () => {
    expect(once('Agent go to sleep', { name: 'Agent' }).kind).toBe('wake');
  });
});

describe('heard-as names and near spellings (D4, ruling)', () => {
  it('an EXACT heard-as entry is an extra name: it wakes at any length, anywhere', () => {
    const tovar = { name: 'Tovar', heardAs: ['Toddy', 'Tovir'] };
    expect(woke(once('what do you think Toddy', tovar))).toMatchObject({ name: 'toddy', near: false });
    expect(woke(once('Tovir, fly up', tovar))).toMatchObject({ name: 'tovir', near: false });
    expect(once('Toddo, fly up', tovar).kind).toBe('none'); // neither on the list nor near Tovar
  });

  it('a heard-as name of two words wakes only whole', () => {
    expect(once('hey drag ee fly up', { name: 'Draggy', heardAs: ['Drag ee'] }).kind).toBe('wake');
    expect(once('the drag race', { name: 'Draggy', heardAs: ['Drag ee'] }).kind).toBe('none');
  });

  it('one letter off the persona name wakes it (near), for 5 letters or more, with the same first letter', () => {
    expect(NEAR_MATCH).toEqual({ maxEdits: 1, minLength: 5 });
    expect(woke(once('Tovir what time is it', { name: 'Tovar' }))).toMatchObject({ near: true, name: 'tovar' });
    expect(once('so Tovor, sit down.', { name: 'Tovar' }).kind).toBe('wake');
    expect(once('the craggy cliff', DRAGGY).kind).toBe('none'); // one letter off, another first letter
    expect(once('Tubir, hi.', { name: 'Tovar' }).kind).toBe('none'); // three letters off
    expect(once('Rax, sit.', { name: 'Rex' }).kind).toBe('none'); // too short for a near match
  });

  it('a heard-as entry gets no letter-off near match: only its closing y sound spelt another way', () => {
    const toddy = { name: 'Draggy', heardAs: ['Toddy'] };
    for (const text of ['Toddo fly up', 'Tody fly up', 'Toady fly up', 'that was a toddler', 'Noddy fly up']) expect(once(text, toddy).kind, text).toBe('none');
    expect(woke(once('Toddi fly up', toddy))).toMatchObject({ name: 'toddy', near: true });
  });
});

describe('after "hey" and on a near spelling (the 2026-12-05 session)', () => {
  const tovar = { name: 'Tovar', heardAs: ['Toddy'] };
  it('"Hey Toddy …" wakes, the words apart or glued by the ears', () => {
    for (const text of ['Hey Toddy, fly up', 'Heytoddy fly up', 'Hey, Toddy what world am I in']) {
      expect(woke(once(text, tovar)).ask, text).toBe(text);
    }
  });
  it('the closing y sound spelt another way wakes, anywhere: Toddi, Toddie, Toddey', () => {
    for (const text of ['Toddi, fly up', 'so Toddie what is the date', 'go to sleep Toddey']) {
      expect(woke(once(text, tovar)), text).toMatchObject({ name: 'toddy', near: true });
    }
    expect(soundsAlike('toddi', 'toddy')).toBe(true);
    for (const heard of ['toady', 'todde', 'tod', 'toddo', 'noddy']) expect(soundsAlike(heard, 'toddy'), heard).toBe(false);
  });
  it('a greeting glued onto a near spelling wakes on the call\'s first word: "Um Hitoddi", "Um Hetoddi"', () => {
    expect(woke(once('Um Hitoddi in my notebook we have anime', tovar))).toMatchObject({ name: 'toddy', near: true });
    expect(woke(once('Um Hetoddi, I want you to walk on the perch', tovar))).toMatchObject({ name: 'toddy', near: true });
    expect(woke(once('Hetovir, sit', tovar))).toMatchObject({ name: 'tovar', near: true });
    expect(woke(once('Hidraggy, fly up'))).toMatchObject({ name: 'draggy', near: true });
    expect(once('Hetoddi!', tovar).kind).toBe('called');
    expect(FUSED_GREETING.test('hitoddi')).toBe(true);
  });
  it('a glued greeting never wakes mid-sentence or on a real word that only starts like one', () => {
    expect(once('I said Hetoddi fly up', tovar).kind).toBe('none');
    expect(once('we are hiring today', { name: 'Ring' }).kind).toBe('none');
    expect(once('he speaks Hebrew', { name: 'Brew' }).kind).toBe('none');
    expect(once('Heart of the world', { name: 'Art' }).kind).toBe('none'); // under 4 letters after the greeting
    expect(once('Hinakama, do you see my OBS', tovar).kind).toBe('none'); // Nakama is not a wake name
    expect(once('Hero, fly up', tovar).kind).toBe('none');
  });
});

describe('the first word of a multi-word name wakes alone (ruling, 2026-12-02)', () => {
  const quillon = { name: 'Tovar Quillon' };
  it('the first word, exact, wakes it anywhere; the full name still wakes', () => {
    expect(woke(once('hey Tovar, fly up', quillon))).toMatchObject({ name: 'tovar', near: false, ask: 'hey Tovar, fly up' });
    expect(woke(once('I think Tovar’s tail is cute', quillon))).toMatchObject({ name: 'tovar', near: false });
    expect(woke(once('so Tovar Quillon, sit down', quillon))).toMatchObject({ name: 'tovar quillon', near: false });
    expect(once('Tovar!', quillon).kind).toBe('called');
  });
  it('the first word near (5 letters or more, the same first letter) wakes it; too far, another first letter or too short does not', () => {
    expect(woke(once('Tovir what time is it', quillon))).toMatchObject({ name: 'tovar', near: true });
    expect(once('Dovar, sit', quillon).kind).toBe('none');
    expect(once('Tubir, sit', quillon).kind).toBe('none');
    expect(once('Bax, sit', { name: 'Rex Draco' }).kind).toBe('none');
    expect(once('Rax, sit', { name: 'Rex Draco' }).kind).toBe('none'); // under 5 letters: exact only
    expect(once('Rex, sit', { name: 'Rex Draco' }).kind).toBe('wake');
  });
  it('a later word alone never wakes it, unless it is a heard-as name', () => {
    expect(once('Quillon, fly up', quillon).kind).toBe('none');
    expect(once('Quillun, fly up', quillon).kind).toBe('none');
    expect(once('Quillon, fly up', { ...quillon, heardAs: ['Quillon'] }).kind).toBe('wake');
  });
  it('a first word on the named filler and title list does not wake alone: the full name is needed', () => {
    for (const lead of ['the', 'my', 'mr', 'lil']) expect(NAME_LEAD_WORDS).toContain(lead);
    expect(once('Lil, fly up', { name: 'Lil Draggy' }).kind).toBe('none');
    expect(once('The, uh, fly up', { name: 'The Wyrm' }).kind).toBe('none');
    expect(once('Mister, sit', { name: 'Mr Scales' }).kind).toBe('none');
    expect(once('hey lil draggy fly up', { name: 'Lil Draggy' }).kind).toBe('wake');
    expect(once('Mr. Scales, sit', { name: 'Mr. Scales' }).kind).toBe('wake');
  });
  it('one-word names are unchanged', () => {
    expect(woke(once('Tovir what time is it', { name: 'Tovar' }))).toMatchObject({ name: 'tovar', near: true });
    expect(once('DRAGGY! look').kind).toBe('wake');
    expect(once('Rax, sit.', { name: 'Rex' }).kind).toBe('none');
  });
  it('wakeWordOf names the word that wakes it: the first word, or the full name when the guard applies', () => {
    expect(wakeWordOf('Tovar Quillon')).toBe('Tovar');
    expect(wakeWordOf('  Draggy ')).toBe('Draggy');
    expect(wakeWordOf('Lil Draggy')).toBe('Lil Draggy');
    expect(wakeWordOf('Mr. Scales')).toBe('Mr. Scales');
    expect(wakeWordOf('')).toBe('');
  });
});

describe('cancel, called, consume-once', () => {
  it('a sentence holding the name that ENDS with a way out is a cancel, carrying nothing', () => {
    for (const text of ['Draggy, never mind.', 'Draggy fly up... oh actually cancel it.', 'okay Draggy go left uh never mind']) {
      const r = once(text);
      expect(r.kind, text).toBe('cancel');
      expect(Object.keys(r), text).toEqual(['kind']);
    }
    for (const text of ["Draggy don't cancel that", 'Draggy never mind the cat, fly up']) expect(once(text).kind, text).toBe('wake');
  });

  it('the cancel rule is one function, read by the loop on an ask that grew over several sentences', () => {
    expect(endsWithCancel('Draggy, fly up and then uh never mind')).toBe(true);
    expect(endsWithCancel('Draggy, fly up')).toBe(false);
    expect(endsWithCancel("Draggy don't cancel that")).toBe(false);
  });

  it('a sentence that is only the name is called: the loop waits for the ask', () => {
    const g = gate();
    final(g, 1, 'The cat is on the desk.', 1000);
    expect(final(g, 2, 'Draggy!', 2000)).toEqual({ kind: 'called', name: 'draggy', near: false, ask: 'Draggy!', context: 'The cat is on the desk.', at: 2000 });
    expect(once('Hey, Draggy?').kind).toBe('called');
  });

  it('consume-once: a wake clears the buffer, and the same final delivered twice never wakes twice', () => {
    const g = gate();
    final(g, 1, 'Before.', 0);
    expect(final(g, 2, 'Draggy, fly up.', 1000).kind).toBe('wake');
    expect(final(g, 2, 'Draggy, fly up.', 1000).kind).toBe('none');
    expect(woke(final(g, 3, 'Draggy, land.', 2000)).context).toBe('');
  });

  it('a cancel keeps the talk before it for the next wake', () => {
    const g = gate();
    final(g, 1, 'Chat, the boss is next.', 1000);
    expect(final(g, 2, 'Draggy, never mind.', 2000).kind).toBe('cancel');
    expect(woke(final(g, 3, 'Draggy, which boss?', 3000)).context).toBe('Chat, the boss is next.');
  });

  it('partials never wake', () => {
    const g = gate();
    expect(g.update({ id: 1, text: 'Draggy look', at: 1000 }).kind).toBe('none');
    expect(final(g, 1, 'The dragon looks away.', 2000).kind).toBe('none');
  });

  it('a thought must finish before another starts; no name or no time is refused', () => {
    const g = gate();
    g.update({ id: 1, text: 'half a', at: 0 });
    expect(() => g.update({ id: 2, text: 'another', at: 10 })).toThrow();
    expect(() => new WakeGate({ name: ' ' })).toThrow('at least one name');
    expect(() => gate().update({ id: 1, text: 'x', at: Number.NaN, final: true })).toThrow();
  });

  it('the context window is thirty seconds', () => expect(WAKE_CONTEXT_MS).toBe(30_000));
});
