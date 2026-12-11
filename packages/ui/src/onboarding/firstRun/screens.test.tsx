import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../voice/install/VoiceInstallPanel.tsx', () => ({ VoiceInstallPanel: () => null }));
import { CONNECT_AGENT_FYI, MeetStep, meetLine, meetTitle } from './MeetStep.tsx';
import { NameStep } from './NameStep.tsx';
import { StreamerStep } from './StreamerStep.tsx';
import { personaSkips, withCompanion } from './PersonaStep.tsx';
import { startDraft } from '../../pages/personas/wizard/draft.ts';
import { startState } from '../../pages/personas/wizard/wizardState.ts';

const COOLDOWNS = { perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 };

it('asks "What should I call you?" with Skip', () => {
  const html = renderToStaticMarkup(<NameStep initial="" onAnswer={async () => undefined} />);
  expect(html).toContain('What should I call you?');
  expect(html).toContain('Skip');
});

it('"Do you stream?" has No preselected', () => {
  const html = renderToStaticMarkup(<StreamerStep onAnswer={async () => undefined} />);
  expect(html).toMatch(/aria-checked="true"[^>]*data-streamer="no"/);
  expect(html).toMatch(/aria-checked="false"[^>]*data-streamer="yes"/);
});

it('the ending: "Meet <name> now?", Yes the default, the user by name, and the FYI line', () => {
  expect(meetTitle('Ember')).toBe('Meet Ember now?');
  expect(meetTitle(null)).toBe('Meet your companion now?');
  expect(meetLine('Sam')).toContain('Sam');
  expect(meetLine(null)).toBe("It's ready to say hello.");
  const html = renderToStaticMarkup(<MeetStep personaName="Ember" userName="Sam" onAnswer={async () => undefined} />);
  expect(html).toContain('Meet Ember now?');
  expect(html).toContain('Sam');
  expect(html).toMatch(/autofocus=""[^>]*>Yes, meet now|>Yes, meet now/);
  expect(html.indexOf('Later')).toBeLessThan(html.indexOf('Yes, meet now'));
  expect(html).toContain('connect an agent to your companion later');
  expect(CONNECT_AGENT_FYI).toContain('Connect an agent');
});

it('the persona step reuses the walk-through: Voice left out until a voice is installed, the companion prefilled', () => {
  expect(personaSkips(false, false)).toEqual(['voice']);
  expect(personaSkips(true, false)).toEqual([]);
  const draft = withCompanion({ id: 'fox', label: 'Fox' })(startDraft(COOLDOWNS));
  expect(draft.companion).toEqual({ id: 'fox', label: 'Fox' });
  expect(startState(draft, personaSkips(false, false)).steps.map((s) => s.id)).toEqual(['general', 'agent', 'companion', 'memory', 'confirm']);
  expect(startState(draft, personaSkips(true, false)).steps.map((s) => s.id)).toEqual(['general', 'agent', 'voice', 'companion', 'memory', 'confirm']);
});

it('the brain is asked once: a brain chosen in the first run leaves the Agent step out, and none chosen keeps it', () => {
  expect(personaSkips(true, true)).toEqual(['agent']);
  expect(personaSkips(false, true)).toEqual(['agent', 'voice']);
  const draft = startDraft(COOLDOWNS);
  expect(startState(draft, personaSkips(false, true)).steps.map((s) => s.id)).toEqual(['general', 'companion', 'memory', 'confirm']);
  expect(startState(draft, personaSkips(true, true)).steps.map((s) => s.id)).toEqual(['general', 'voice', 'companion', 'memory', 'confirm']);
  // the persona's own brain stays unset, so it runs on the Settings brain the first run just saved
  expect(draft.persona.brain).toBeUndefined();
});
