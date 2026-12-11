/** The New persona card's manual path: an editor on a blank persona (the daemon's own defaults, so every field renders),
 *  and Save sends only what the user changed, so the daemon fills the rest from its defaults with the real id. */
import { expect, it } from 'vitest';
import { blankPersona, newPersonaPayload } from './personas.ts';

const COOLDOWNS = { perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 };

it('the blank persona has every field, empty where it is the user’s to fill, and off', () => {
  const b = blankPersona(COOLDOWNS);
  expect(b.name).toBe('');
  expect(b.displayName).toBe('');
  expect(b.enabled).toBe(false);
  expect(b.cooldowns).toEqual(COOLDOWNS);
  expect(Array.isArray(b.commands)).toBe(true);
  expect(b.filters.respondToMentions).toEqual([]);
  expect(b.streamerBot.replyActionName).toBe('');
});

it('Save sends the name and only the changed fields; a nested change sends only its changed leaves', () => {
  const blank = blankPersona(COOLDOWNS);
  const draft = { ...blank, name: 'Sable', displayName: 'Sable', filters: { ...blank.filters, respondToQuestions: true }, memory: { ...blank.memory, viewerMemoryEnabled: true } };
  expect(newPersonaPayload(blank, draft)).toEqual({
    name: 'Sable',
    displayName: 'Sable',
    filters: { respondToQuestions: true },
    memory: { viewerMemoryEnabled: true },
  });
});

it('untouched, only the name goes (the daemon names the mentions and the Streamer.bot action after the real id)', () => {
  const blank = blankPersona(COOLDOWNS);
  expect(newPersonaPayload(blank, { ...blank, name: 'Sable' })).toEqual({ name: 'Sable' });
});

it('the name is trimmed; a list or the avatar goes whole; created on, enabled goes too', () => {
  const blank = blankPersona(COOLDOWNS);
  const cmd = { trigger: '!about', enabled: true, aiMode: false, staticText: 'hi', aiContext: '', cooldownSeconds: 0 };
  const draft = { ...blank, name: '  Sable ', enabled: true, commands: [cmd], avatar: { ...blank.avatar, thoughtSeeds: ['hm'] } };
  const p = newPersonaPayload(blank, draft);
  expect(p.name).toBe('Sable');
  expect(p.enabled).toBe(true);
  expect(p.commands).toEqual([cmd]);
  expect(p.avatar).toEqual(draft.avatar);
});
