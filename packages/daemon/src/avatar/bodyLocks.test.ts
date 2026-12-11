/**
 * Spellbook chapters locked by connection health, (b): the live skill table the brain is offered marks a
 * locked connector's rows locked, with the reason ("OBS is not connected" / "Streamer.bot is not connected"), instead
 * of offering them as open (the walk: with OBS off, the brain fired `look` without knowing OBS was off).
 */
import { describe, expect, it } from 'vitest';
import { HELPER_QUESTION_CALL, SKILL_BOOK, skillLines, type SkillWorld } from '@nakama/contracts/skillBook';
import { seatLocks } from '@nakama/contracts/connectorHealth';
import type { MoveRegistry } from '@nakama/contracts/body';
import { CompanionBody, SKILL_BOOK_TAG } from './body.js';

const FOX: MoveRegistry = {
  actions: [{ name: 'sit', does: 'sit: a posture it settles into and stays in a while' }],
  places: ['left', 'centre', 'right'].map((name) => ({ name, is: `the ${name} of the floor`, holds: 'lands' as const })),
  energies: [{ name: 'calm', is: 'settled and slow' }],
  body: { walk: true, fly: false, hover: false, land: false },
};
// Brain topology V1: the chat seat joins with the helper's question call (ask_chat), not `recent`.
const SEATS = { obs: ['look'], chat: [HELPER_QUESTION_CALL], data: ['recall'] } as const;
const does = (name: string): string => SKILL_BOOK.rows.find((r) => r.name === name)!.does;
const LOOK = does('look');
const ASK_CHAT = does('ask_chat');

function table(locks: Record<string, string>): string[] {
  const body = new CompanionBody({ send: () => undefined, seats: () => SEATS, locks: () => locks });
  body.ingest({ kind: 'moveRegistry', registry: { v: 1, ...FOX } });
  const page = body.page();
  return page.slice(page.indexOf(`<${SKILL_BOOK_TAG}>\n`) + SKILL_BOOK_TAG.length + 3, page.indexOf(`\n</${SKILL_BOOK_TAG}>`)).split('\n');
}

describe('the live skill table marks a locked connector\'s rows locked', () => {
  it('both connectors up: look and ask_chat are offered open, as before', () => {
    const rows = table(seatLocks({ obs: true, streamerbot: true }));
    expect(rows).toContain(`look: ${LOOK}`);
    expect(rows).toContain(`ask_chat WORDS: ${ASK_CHAT}`);
    expect(rows.join('\n')).not.toContain('locked');
  });

  it('OBS down: look is shown locked with "OBS is not connected"; chat stays open', () => {
    const rows = table(seatLocks({ obs: false, streamerbot: true }));
    expect(rows).toContain(`look (locked: OBS is not connected): ${LOOK}`);
    expect(rows).not.toContain(`look: ${LOOK}`);
    expect(rows).toContain(`ask_chat WORDS: ${ASK_CHAT}`);
  });

  it('Streamer.bot down: ask_chat is shown locked with "Streamer.bot is not connected"; look stays open', () => {
    const rows = table(seatLocks({ obs: true, streamerbot: false }));
    expect(rows).toContain(`ask_chat (locked: Streamer.bot is not connected): ${ASK_CHAT}`);
    expect(rows).toContain(`look: ${LOOK}`);
  });

  it('a lock never opens a row: a locked seat that has not joined is still not shown', () => {
    const world: SkillWorld = { registry: FOX, seats: {}, locks: { obs: 'OBS is not connected' } };
    expect(skillLines(SKILL_BOOK, world).join('\n')).not.toMatch(/^look/m);
  });

  it('a seat with no connector is never locked (data, the movement rows)', () => {
    const rows = table(seatLocks({ obs: false, streamerbot: false }));
    expect(rows.some((l) => l.startsWith('recall WORDS: '))).toBe(true);
    expect(rows).toContain('center: goes to the middle of the floor');
  });
});
