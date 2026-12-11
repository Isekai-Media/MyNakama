import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ getProfile: vi.fn() }));
vi.mock('../api/profile.ts', () => ({ getProfile: h.getProfile }));
import { useProfile } from './profile.ts';

const answer = {
  profile: 'streamer' as const,
  profiles: ['streamer', 'desktop'] as const,
  modules: [],
  choices: [{ id: 'streamer' as const, available: true }, { id: 'desktop' as const, available: true }],
};

beforeEach(() => {
  useProfile.setState({ profile: undefined, snapshot: undefined });
  h.getProfile.mockReset();
});

it('keeps the daemon\'s whole answer beside the profile, choices included', async () => {
  h.getProfile.mockResolvedValue(answer);
  await useProfile.getState().load();
  expect(useProfile.getState().profile).toBe('streamer');
  expect(useProfile.getState().snapshot).toEqual(answer);
});

it('a switch\'s reply replaces both', () => {
  useProfile.getState().setSnapshot({ ...answer, profile: 'desktop' });
  expect(useProfile.getState().profile).toBe('desktop');
  expect(useProfile.getState().snapshot?.profile).toBe('desktop');
});

it('a live profile change moves the snapshot\'s copy too, and keeps the choices', () => {
  useProfile.getState().setSnapshot(answer);
  useProfile.getState().setProfile('desktop');
  expect(useProfile.getState().snapshot).toEqual({ ...answer, profile: 'desktop' });
  useProfile.setState({ snapshot: undefined });
  useProfile.getState().setProfile('streamer');
  expect(useProfile.getState().snapshot).toBeUndefined();
});

it('an unreachable daemon leaves the snapshot unread', async () => {
  h.getProfile.mockRejectedValue(new Error('down'));
  await useProfile.getState().load();
  expect(useProfile.getState().snapshot).toBeUndefined();
});
