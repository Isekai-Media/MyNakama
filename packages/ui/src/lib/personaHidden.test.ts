/** Hide, never delete (ruling 3): the reply markers, the voice effect, On, the accent colour and the 2D
 *  sprite stay in the schema, and a save from the UI can change none of them. */
import { expect, it } from 'vitest';
import { blankPersona, newPersonaPayload } from '../api/personas.ts';
import type { PersonaConfig } from '../api/types.ts';
import { HIDDEN_FIELDS, PROTOCOL_FIELDS, SHOW_VOICE_EFFECTS, editorSavePayload } from './personaHidden.ts';

const COOLDOWNS = { perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 };
const saved = (): PersonaConfig => {
  const p = { ...blankPersona(COOLDOWNS), id: 'sable', name: 'Sable', displayName: 'Sable', enabled: true };
  return { ...p, avatar: { ...p.avatar, voice: { ...p.avatar.voice, fx: 'radio', rate: 1 } } };
};

it('voice effects are hidden behind their one constant; the protocol is the reply markers', () => {
  expect(SHOW_VOICE_EFFECTS).toBe(false);
  expect(PROTOCOL_FIELDS).toEqual(['responseFormat']);
  expect(HIDDEN_FIELDS).toEqual(expect.arrayContaining(['responseFormat', 'color', 'enabled', 'sprite']));
});

it('the editor’s Save never sends the hidden fields, whatever the draft holds', () => {
  const draft = { ...saved(), responseFormat: { openMarker: 'X', closeMarker: 'Y', skipMarker: 'Z' }, color: '#000000', enabled: false, sprite: { enabled: true }, name: 'Sable 2' };
  const payload = editorSavePayload(saved(), draft);
  for (const key of HIDDEN_FIELDS) expect(key in payload).toBe(false);
  expect('id' in payload).toBe(false);
  expect(payload.name).toBe('Sable 2');
});

it('the voice effect is put back to the saved one; the other voice fields are the draft’s', () => {
  const base = saved();
  const draft = { ...base, avatar: { ...base.avatar, voice: { ...base.avatar.voice, fx: 'cave', rate: 1.5 } } };
  const voice = editorSavePayload(base, draft).avatar!.voice;
  expect(voice.fx).toBe('radio');
  expect(voice.rate).toBe(1.5);
  const noFx = { ...base, avatar: { ...base.avatar, voice: { ...base.avatar.voice, fx: undefined } } };
  expect('fx' in editorSavePayload(noFx, draft).avatar!.voice).toBe(false);
});

it('a new persona never sends reply markers, even if a draft changed them', () => {
  const blank = blankPersona(COOLDOWNS);
  const draft = { ...blank, name: 'Sable', responseFormat: { openMarker: 'X', closeMarker: 'Y', skipMarker: 'Z' } };
  expect('responseFormat' in newPersonaPayload(blank, draft)).toBe(false);
});
