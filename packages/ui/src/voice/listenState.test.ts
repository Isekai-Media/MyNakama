import { expect, it } from 'vitest';
import { outputLabel } from './listenState.ts';
import { nobodyCanHear } from '../components/voiceCli.ts';

it('the existing Talk nobodyCanHear rule recognizes a registered listen player without calling it OBS', () => {
  expect(nobodyCanHear({ renderers: [{ id: 'r1', source: 'listen', since: 0 }] })).toBe(false);
  expect(nobodyCanHear({ renderers: [] })).toBe(true);
});
it('labels Both, fallback and unavailable recipients honestly from the output snapshot', () => {
  const desk = { id: 'desk', source: 'listen' }, obs = { id: 'obs', source: 'overlay' };
  expect(outputLabel({ choice: 'both', owner: desk, recipients: [desk, obs], fallback: false }, 'desk')).toBe('playing here and through OBS');
  expect(outputLabel({ choice: 'here', owner: obs, recipients: [obs], fallback: true }, 'desk')).toContain('fallback: Here has no ready player');
  expect(outputLabel({ choice: 'obs', owner: desk, recipients: [desk], fallback: true }, 'desk')).toContain('fallback: no OBS page connected');
  expect(outputLabel({ choice: 'here', owner: desk, recipients: [desk], fallback: false }, 'other')).toBe('playing in another window');
  expect(outputLabel({ choice: 'both', owner: null, recipients: [], fallback: true })).toBe('nowhere — no ready output');
  expect(outputLabel(null)).toBe('nowhere — connection unknown');
});
