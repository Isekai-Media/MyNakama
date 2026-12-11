import { expect, it, vi } from 'vitest';
import { detectCompanionClis, CompanionCliDetector } from './companion.js';
it('separates PATH resolution, version success, version failure and absence for all four commands', async () => {
  const resolve = vi.fn(async c => c === 'grok' ? null : '/test/' + c);
  const probe = vi.fn(async c => c === 'codex' ? 'codex-cli 0.164.0' : null);
  const found = await detectCompanionClis({ resolve, probe, loginSeen: async () => false });
  expect(resolve.mock.calls.map(c => c[0])).toEqual(['claude', 'codex', 'grok', 'gemini']);
  expect(found.find(c => c.id === 'codex')).toMatchObject({ installed: true, versionStatus: 'known', version: 'codex-cli 0.164.0' });
  expect(found.find(c => c.id === 'claude')).toMatchObject({ installed: true, versionStatus: 'unavailable' });
  expect(found.find(c => c.id === 'grok')).toMatchObject({ installed: false, versionStatus: 'not-found' });
  expect(found.find(c => c.id === 'gemini')).toMatchObject({ installed: true, launchable: false });
  expect(probe).not.toHaveBeenCalledWith('grok');
  expect(found.find(c => c.id === 'codex')?.resolvedPath).toBe('/test/codex');
  expect(probe).toHaveBeenCalledWith('codex', '/test/codex');
  expect(found.every(c => typeof c.checkedAt === 'number')).toBe(true);
});
it('shares a refresh and updates the cached result after a new install', async () => {
  let installed = false;
  const resolve = vi.fn(async () => installed ? '/test/cli' : null);
  // Codex is ranked by version, so its copy must print one to count as installed.
  const detector = new CompanionCliDetector({ resolve, probe: async (c) => c === 'codex' ? 'codex-cli 0.175.0' : null, loginSeen: async () => false });
  const one = detector.refresh(), two = detector.refresh();
  expect(one).toBe(two);
  expect((await one).every(c => !c.installed)).toBe(true);
  installed = true;
  expect((await detector.refresh()).every(c => c.installed)).toBe(true);
  expect(resolve).toHaveBeenCalledTimes(8);
});
