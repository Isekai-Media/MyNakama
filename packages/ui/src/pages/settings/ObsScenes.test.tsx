import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ObsScenes } from './ObsScenes.tsx';
const fixture = vi.hoisted(() => ({ problem: undefined as string | undefined, seen: {} as Record<string, unknown> }));
vi.mock('../../api/obsScenes.ts', async importOriginal => {
  const actual = await importOriginal<typeof import('../../api/obsScenes.ts')>();
  return { ...actual, unknownObsScene: () => ({ ...actual.unknownObsScene(), problem: fixture.problem, ...fixture.seen }) };
});
afterEach(() => { fixture.problem = undefined; fixture.seen = {}; });
it('server render is safe and names the existing-animation presets honestly', () => {
  const html = renderToStaticMarkup(<ObsScenes />);
  expect(html).toContain('OBS unavailable');
  expect(html).toContain('existing animations');
  expect(html).toContain('current preferences');
});
it.each([
  ['password-needed', 'OBS needs a password'],
  ['password-wrong', 'OBS rejected the password'],
  ['unreachable', 'Reconnecting automatically'],
])('explains %s without promising automatic password retries', (problem, message) => {
  fixture.problem = problem;
  const html = renderToStaticMarkup(<ObsScenes />);
  expect(html).toContain(message);
  if (problem.startsWith('password')) {
    expect(html).toContain('Update it in the OBS connection settings');
    expect(html).not.toContain('Reconnecting automatically');
  }
});

it('says plainly that it is not connected, before the reason', () => {
  const html = renderToStaticMarkup(<ObsScenes />);
  expect(html).toContain('Not connected to OBS.');
  expect(html).not.toContain('Connected to OBS.');
  expect(html).not.toContain('Stream:');
});
it('connected: says so, and names the scene it sees and whether OBS is live and recording', () => {
  fixture.seen = { state: 'connected', scene: 'BRB', scenes: ['BRB', 'Gaming'], live: true, recording: false };
  const html = renderToStaticMarkup(<ObsScenes />);
  expect(html).toContain('Connected to OBS.');
  expect(html).not.toContain('Not connected');
  expect(html).toContain('Scene: BRB');
  expect(html).toContain('Stream: live');
  expect(html).toContain('Recording: off');
  fixture.seen = { ...fixture.seen, live: false, recording: true };
  const later = renderToStaticMarkup(<ObsScenes />);
  expect(later).toContain('Stream: not live');
  expect(later).toContain('Recording: on');
});
it('each scene has an energy choice beside its behaviour: no change, or one of the companion`s energies', () => {
  fixture.seen = { state: 'connected', scene: 'BRB', scenes: ['BRB', 'Gaming'], energies: { BRB: 'idle' } };
  const html = renderToStaticMarkup(<ObsScenes />);
  expect(html).toContain('aria-label="Energy for BRB"');
  expect(html).toContain('aria-label="Energy for Gaming"');
  expect(html).toContain('aria-label="Behaviour for BRB"');
  const select = (scene: string) => html.slice(html.indexOf(`aria-label="Energy for ${scene}"`)).split('</select>')[0]!;
  expect(select('BRB')).toContain('<option value="idle" selected="">Idle</option>');
  expect(select('Gaming')).toContain('<option value="" selected="">No change</option>');
  for (const label of ['Idle', 'Calm', 'Lively', 'Hyper']) expect(select('Gaming')).toContain(`>${label}</option>`);
});
it('a saved energy the picker does not list is still shown, so saving another scene never drops it', () => {
  fixture.seen = { state: 'connected', scene: 'BRB', scenes: ['BRB'], energies: { BRB: 'frantic' } };
  const html = renderToStaticMarkup(<ObsScenes />);
  expect(html).toContain('<option value="frantic" selected="">frantic</option>');
});
it('the page offers nothing that changes OBS: no button, and only the two choices per scene', () => {
  fixture.seen = { state: 'connected', scene: 'BRB', scenes: ['BRB', 'Gaming'] };
  const html = renderToStaticMarkup(<ObsScenes />);
  expect(html).not.toContain('<button');
  expect(html.split('<select').length - 1).toBe(4);
});
