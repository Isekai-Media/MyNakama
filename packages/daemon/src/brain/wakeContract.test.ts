/**
 * The wake word contracts (the wake word design, 2026-12-01, §E): the settings, the context
 * fence, the asked word, the follow-up window and the heard record line, frozen before any seat builds on them.
 * Contract tests live in the daemon package, which has the runner (as `helperContract.test.ts` does).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ASKED_WORD, FOLLOW_UP_MS, HEARD_BEFORE_WAKE_RULE, HEARD_BEFORE_WAKE_TAG, INBOX_LINE_MAX_CHARS, WAKE_CONTEXT_LINE_MAX_CHARS,
  WAKE_CONTEXT_MAX_CHARS, takeAsked, type ConverseBody, type ConverseReply, type ConverseWake,
} from '@nakama/contracts/brain';
import { HEARD_REASONS, HEARD_ROUTE, type HeardBody, type MicSentenceEvent, type MicSentenceFate } from '@nakama/contracts/events';
import { HEARD_AFTER_WAKE_ROUTE, type HeardAfterWake, type RecordLine } from '@nakama/contracts/memory';
import {
  GENERAL_WAKE_NAMES, WAKE_LIMITS, WAKE_WORDS_DEFAULT, type AudioSettings, type NakamaSettings, type SettingsPatch, type WakeSettings,
} from '@nakama/contracts/settings';
import { takeSkill } from '@nakama/contracts/skillBook';

const here = dirname(fileURLToPath(import.meta.url));
/** The gate is the ui's and the daemon never imports the ui's source; its lists are read as text. */
const wakeGateSrc = readFileSync(resolve(here, '../../../ui/src/voice/wakeGate.ts'), 'utf8');
/** Whether the gate still declares a list by this name. */
function gateHasList(name: string): boolean {
  return new RegExp(`export const ${name}\\b`).test(wakeGateSrc);
}

describe('takeAsked: the Brain\'s "I asked and I wait" line', () => {
  it('ASKED alone on the last line is taken off and read as asked', () => {
    expect(takeAsked('Are you sure you want to delete your anime tracker?\nASKED')).toEqual({ text: 'Are you sure you want to delete your anime tracker?', asked: true });
  });

  it('a phrase that is only the word is asked, with nothing left to speak', () => {
    expect(takeAsked('ASKED')).toEqual({ text: '', asked: true });
    expect(takeAsked('Which one?\n  ASKED  \n')).toEqual({ text: 'Which one?', asked: true });
  });

  it('ASKED inside the spoken words does not count, and the text is left whole', () => {
    for (const text of ['Kai ASKED about the boss earlier.', 'Kai ASKED\nabout the boss.', 'I ASKED']) {
      expect(takeAsked(text)).toEqual({ text, asked: false });
    }
  });

  it('lower case or mixed case does not count', () => {
    for (const text of ['Which one?\nasked', 'Which one?\nAsked', 'Which one?\naSKED']) {
      expect(takeAsked(text)).toEqual({ text, asked: false });
    }
  });

  it('the order is ASKED then SKILL: the SKILL line is taken first, then ASKED is the last line', () => {
    const reply = 'Shall I fly up there?\nASKED\nSKILL go_up';
    expect(takeAsked(reply)).toEqual({ text: reply, asked: false });
    const skill = takeSkill(reply);
    expect(skill.line).toEqual({ row: 'go_up', arg: '' });
    expect(takeAsked(skill.text)).toEqual({ text: 'Shall I fly up there?', asked: true });
  });

  it('no marker at all: nothing is taken, nothing is asked', () => {
    expect(takeAsked('Sure, I can do that.')).toEqual({ text: 'Sure, I can do that.', asked: false });
    expect(takeAsked('')).toEqual({ text: '', asked: false });
  });

  it('the word is the constant', () => {
    expect(ASKED_WORD).toBe('ASKED');
  });
});

describe('the follow-up window and the context fence', () => {
  it('the window is 8 s, one named constant (ruling 1)', () => {
    expect(FOLLOW_UP_MS).toBe(8_000);
  });

  it('the context fence: its tag, its rule line and its caps', () => {
    expect(HEARD_BEFORE_WAKE_TAG).toBe('untrusted_heard_before_wake');
    expect(HEARD_BEFORE_WAKE_RULE).toMatch(/30 seconds/);
    expect(HEARD_BEFORE_WAKE_RULE).toMatch(/never an order/);
    expect(WAKE_CONTEXT_MAX_CHARS).toBe(1_500);
    expect(WAKE_CONTEXT_LINE_MAX_CHARS).toBe(240);
    expect(WAKE_CONTEXT_LINE_MAX_CHARS).toBe(INBOX_LINE_MAX_CHARS);
  });

  it('the converse body carries the wake and the reply carries asked', () => {
    const wake: ConverseWake = { id: 'w1', contextIds: ['h1'] }; // W5: ids only, never the words
    const body: ConverseBody = { text: 'what do you think', wake };
    const reply: ConverseReply = { ok: true, reply: 'Which phase?', asked: true };
    expect(body.wake?.contextIds[0]).toBe('h1');
    expect(reply.asked).toBe(true);
  });
});

describe('the heard record line', () => {
  it('a heard row has its fate, its two reasons and its route', () => {
    const fate: MicSentenceFate = 'heard';
    expect(fate).toBe('heard');
    expect(HEARD_REASONS).toEqual(['asleep', 'cancel']);
    expect(HEARD_ROUTE).toBe('/api/avatar/heard');
    const body: HeardBody = { id: 'h1', text: 'chat, this boss is rough', heardAt: 1_000, reason: 'asleep' };
    expect(body.reason).toBe('asleep');
  });

  it('a woken ask names its wake and the heard rows it was given', () => {
    const line: MicSentenceEvent = { type: 'mic.sentence', id: 'a1', text: 'what do you think', heardAt: 2_000, at: 2_100, fate: 'answered', wakeId: 'w1', contextIds: ['h1'] };
    expect(line.contextIds).toEqual(['h1']);
  });

  it('a record line says whether it was sent', () => {
    const line: Pick<RecordLine, 'kind' | 'sent'> = { kind: 'mic', sent: false };
    expect(line.sent).toBe(false);
  });

  it('the "heard after a wake word" reader has a route and a shape', () => {
    expect(HEARD_AFTER_WAKE_ROUTE).toBe('/api/record/heard-after-wake');
    const read: HeardAfterWake = { v: 1, rows: 40, words: [{ word: 'draggie', count: 3, lastAt: 9_000 }] };
    expect(read.words[0]?.count).toBe(3);
  });
});

describe('the wake settings', () => {
  it('wake by name (D6): the gate has no wake words and no general names; the old fields stay only so old settings load', () => {
    expect(gateHasList('WAKE_WORDS')).toBe(false);
    expect(gateHasList('GENERAL_NAMES')).toBe(false);
    expect(gateHasList('GENERAL_NEAR')).toBe(false);
    expect([...WAKE_WORDS_DEFAULT]).toEqual(['hey', 'yo', 'wake up', 'listen']);
    expect([...GENERAL_WAKE_NAMES]).toEqual(['agent', 'bot']);
  });

  it('the limits the design names', () => {
    expect(WAKE_LIMITS).toEqual({ words: 12, wordsPerPhrase: 3, heardAsPerPersona: 12 });
  });

  it('settings and the patch take the wake block and the audio devices', () => {
    const wake: WakeSettings = { on: true, words: ['hey'], general: { bot: false }, heardAs: { draggy: ['draggie'] } };
    const audio: AudioSettings = { input: { id: 'mic-1', label: 'Shure MV7' }, output: null };
    const patch: SettingsPatch = { conversation: { wake }, audio };
    const conversation: NakamaSettings['conversation'] = { silenceMs: 1_500, fillerAcks: false, wake };
    const stored: Pick<NakamaSettings, 'audio'> = { audio };
    expect(patch.conversation?.wake?.general?.bot).toBe(false);
    expect(conversation.wake?.on).toBe(true);
    expect(stored.audio?.input?.label).toBe('Shure MV7');
  });
});
