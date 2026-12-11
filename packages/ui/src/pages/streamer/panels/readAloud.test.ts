/** "Read events out loud" (2026-11-24): the same persona `avatar.tts` field, no new storage. It is
 *  the Events and alerts card's settings face, behind its gear. */
import { expect, it, vi } from 'vitest';
vi.mock('./AiPanel.tsx', () => ({ AiPanel: () => null }));
vi.mock('./EventsPanel.tsx', () => ({ EventsPanel: () => null }));
vi.mock('../ChatPanel.tsx', () => ({ ChatPanel: () => null }));
vi.mock('../GlancePanel.tsx', () => ({ GlancePanel: () => null, GlanceSummary: () => null }));
vi.mock('../../memory/MemoryLink.tsx', () => ({ MemoryLink: () => null }));
import { defaultAvatarConfig, READ_ALOUD_SAVED_GAPS } from '@nakama/contracts/avatar';
import { blankPersona } from '../../../api/personas.ts';
import { STREAMER_PANELS } from '../panels.ts';
import { EventsCard, EventsGear } from './EventsCard.tsx';
import { MENTIONS_HINT, READ_ALOUD_DEFAULT, READ_ALOUD_EVENTS, readAloudOf, readAloudPatch } from './ReadAloudPanel.tsx';

const persona = { ...blankPersona({ perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 }), id: 'sable', name: 'Sable' };

it('reads the persona’s own switches, a missing one as the daemon reads it', () => {
  expect(readAloudOf(undefined)).toEqual(READ_ALOUD_SAVED_GAPS);
  const on = { ...persona, avatar: { ...persona.avatar, tts: { enabled: true, mentions: true } } };
  expect(readAloudOf(on as never)).toMatchObject({ enabled: true, mentions: true, alerts: true });
  // A saved tts with no `mentions` shows mentions off: the daemon reads it off (`brain.ts`), never the new default.
  const gap = { ...persona, avatar: { ...persona.avatar, tts: { enabled: true, alerts: true } } };
  expect(readAloudOf(gap as never).mentions).toBe(false);
  // A saved avatar with no tts at all shows read aloud off, as the daemon stays silent for it.
  expect(readAloudOf({ avatar: { ...persona.avatar, tts: undefined } } as never).enabled).toBe(false);
});

// 2026-12-02: a new persona starts with read aloud on: alerts, command replies and mentions; idle thoughts off.
it('a new persona reads aloud by default, the same default the contract writes', () => {
  expect(READ_ALOUD_DEFAULT).toEqual({ enabled: true, alerts: true, commands: true, thoughts: false, mentions: true });
  expect(defaultAvatarConfig().tts).toEqual(READ_ALOUD_DEFAULT);
  expect(readAloudOf(persona)).toEqual(READ_ALOUD_DEFAULT);
});

// The mentions switch says whether the chat CLI's answer to a mention is spoken; with one chat road (2026-12-07) it
// names no other switch.
it('keeps the mentions switch, on by default for a new persona, and its hint names no retired switch', () => {
  expect(READ_ALOUD_DEFAULT.mentions).toBe(true);
  expect(MENTIONS_HINT).toMatch(/^On by default for a new persona\./);
  expect(READ_ALOUD_EVENTS.find((e) => e.key === 'mentions')?.hint).toBe(MENTIONS_HINT);
  expect(MENTIONS_HINT).not.toMatch(/Brain chat turns|no effect/);
});

it('a flip saves only avatar.tts, with the rest of the avatar as read', () => {
  const patch = readAloudPatch(persona, { enabled: true });
  expect(Object.keys(patch)).toEqual(['avatar']);
  expect(patch.avatar.tts).toEqual({ ...READ_ALOUD_DEFAULT, ...persona.avatar.tts, enabled: true });
  expect({ ...patch.avatar, tts: undefined }).toEqual({ ...persona.avatar, tts: undefined });
});

// No Read events out loud card and no AI card; the switches are the Events
// and alerts card's settings face behind its gear (was: their own card, and the AI card right after Chat).
it('the read-out-loud switches live behind the Events card\'s gear, not in a card of their own', () => {
  const ids = STREAMER_PANELS.map((p) => p.id);
  expect(ids).not.toContain('streamer.readAloud');
  expect(ids).not.toContain('streamer.ai');
  expect(STREAMER_PANELS.find((p) => p.id === 'streamer.events')).toMatchObject({ title: 'Events and alerts', Component: EventsCard, Aside: EventsGear });
  expect(STREAMER_PANELS.filter((p) => p.top).map((p) => p.id)).toEqual(['streamer.glance']);
});
