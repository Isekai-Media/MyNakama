import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { readToggles, TALK_TOGGLES, TOGGLE_LABELS, toggleAsk } from './toggles.ts';

// Security read test 18, the page's half: the page asks for a flip by name and state only; the merge that keeps
// `words`, `general`, `heardAs` and every other avatar field is the shell's (talk_box_tests.rs t18).
it('asks the shell for a flip with the switch name and its state, nothing else', () => {
  for (const name of TALK_TOGGLES) {
    expect(toggleAsk(name, true)).toEqual({ name, on: true });
    expect(Object.keys(toggleAsk(name, false)).sort()).toEqual(['name', 'on']);
  }
});

it('never builds a settings or persona patch on the page', () => {
  const src = ['toggles.ts', 'talkShell.ts', 'TalkBoxPage.tsx'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  expect(src).not.toMatch(/heardAs|wakeSwitchPatch|SettingsPatch|putSettings|updatePersona/);
});

it('lists the switches in the row order: Persona first, then Mic, Wake by name, Its voice, Quiet hours', () => {
  expect(TALK_TOGGLES.map((t) => TOGGLE_LABELS[t])).toEqual(['Persona', 'Mic', 'Wake by name', 'Its voice', 'Quiet hours']);
});

it('the persona switch reads its real state: the companion persona is on when it is switched on or its CLI runs', () => {
  const personas = [{ id: 'a', avatar: { enabled: false } }, { id: 'b', enabled: false, avatar: { enabled: true } }];
  const main = (personaId: string, state: string) => ({ personaId, role: 'main', state });
  expect(readToggles({ personas, clis: [] }).persona).toBe(false);
  expect(readToggles({ personas: [{ ...personas[1]!, enabled: true }], clis: [] }).persona).toBe(true);
  expect(readToggles({ personas, clis: [main('b', 'running')] }).persona).toBe(true);
  expect(readToggles({ personas, clis: [main('b', 'spawning')] }).persona).toBe(true);
  expect(readToggles({ personas, clis: [main('b', 'stopped'), main('a', 'running')] }).persona).toBe(false); // another persona is not the companion
  expect(readToggles({ personas, clis: [{ personaId: 'b', role: 'conversation', state: 'running' }] }).persona).toBe(false); // a pool CLI is not the persona's On
  // Unreadable: the switch shows disabled rather than guessing Off.
  expect(readToggles({ personas, clis: null }).persona).toBe(null);
  expect(readToggles({ personas: [{ ...personas[1]!, enabled: true }], clis: null }).persona).toBe(true);
  expect(readToggles({ personas: null, clis: [] }).persona).toBe(null);
});

it('reads each state from the daemon answers, and null when one is missing', () => {
  const states = readToggles({
    settings: { profile: 'desktop', conversation: { wake: { on: false, words: ['ember'] } as never }, companion: { quietHours: { enabled: true } } },
    personas: [{ id: 'a', avatar: { enabled: false } }, { id: 'b', avatar: { enabled: true, voice: { enabled: true } } }],
    mic: { on: true },
  });
  expect(states).toEqual({ persona: null, mic: true, wake: false, voice: true, 'quiet-hours': true });
  expect(readToggles({})).toEqual({ persona: null, mic: null, wake: null, voice: null, 'quiet-hours': null });
  // Unset wake: the profile decides (off at a desk and on a stream).
  expect(readToggles({ settings: { profile: 'desktop' } }).wake).toBe(false);
  expect(readToggles({ settings: { profile: 'streamer' } }).wake).toBe(false);
});
