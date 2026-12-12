import { expect, it, vi } from 'vitest';
import { join } from 'node:path';
import Fastify from 'fastify';
import { readFileSync } from 'node:fs';
import { healthRoute, type HealthDeps } from './health.js';
import { DAEMON_COMMIT, readBuildCommit } from '../../version.js';

/** Run the bundler's actual stamp block with in-memory IO; never package assets or write a real stamp. */
async function bundleStamp(status: string) {
  const source = readFileSync(new URL('../../../../../scripts/build/bundle-daemon.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('\n', source.indexOf("await cp(join(daemon, 'dist')")) + 1;
  const end = source.indexOf("await writeFile(join(output, 'packages/daemon/package.json')", start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const files = new Map([[join('payload', 'packages/daemon/dist/build-commit.json'), JSON.stringify({ commit: 'b'.repeat(40) })]]);
  const git = vi.fn((_command: string, args: string[]) => args[0] === 'status' ? status : 'a'.repeat(40));
  const log = vi.fn();
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  await new AsyncFunction('execFileSync', 'writeFile', 'rm', 'join', 'root', 'output', 'console', source.slice(start, end))(
    git, async (path: string, value: string) => { files.set(path, value); }, async (path: string) => { files.delete(path); }, join, 'repo', 'payload', { log },
  );
  return { files, git, log };
}

it.each([' M packages/ui/src/App.tsx\n', 'M  packages/daemon/src/version.ts\n'])('a dirty bundle succeeds without a stamp, including a stale copied stamp (%s)', async status => {
  const { files, git, log } = await bundleStamp(status);
  expect(git).toHaveBeenCalledWith('git', ['status', '--porcelain', '--untracked-files=no'], expect.any(Object));
  expect(files.size).toBe(0);
  expect(log).toHaveBeenCalledTimes(1);
  expect(readBuildCommit(() => { throw new Error('no stamp'); })).toBe('dev');
});

it('a clean bundle retains the full HEAD stamp and logs no dirty warning', async () => {
  const { files, log } = await bundleStamp('');
  expect(readBuildCommit(() => [...files.values()][0]!)).toBe('a'.repeat(40));
  expect(log).not.toHaveBeenCalled();
});

it('a dev daemon says dev and a packaged stamp must be a full commit', () => {
  expect(DAEMON_COMMIT).toBe('dev');
  expect(readBuildCommit(() => '{"commit":"' + 'a'.repeat(40) + '"}')).toBe('a'.repeat(40));
  for (const value of ['{}', 'broken', '{"commit":"fake"}']) expect(readBuildCommit(() => value)).toBe('dev');
  expect(readBuildCommit(() => { throw new Error('missing'); })).toBe('dev');
  const bundle = readFileSync(new URL('../../../../../scripts/build/bundle-daemon.mjs', import.meta.url), 'utf8');
  expect(bundle).toContain("'rev-parse', 'HEAD'");
  expect(bundle).toContain('packages/daemon/dist/build-commit.json');
});

it('health carries version and commit', async () => {
  const app = Fastify();
  try {
    await healthRoute(app, { sbConnected: () => false, sbState: () => 'disconnected', personas: { counts: async () => ({ total: 0, enabled: 0 }) }, manager: { runningCount: () => 0 } } as HealthDeps);
    expect((await app.inject('/api/health')).json()).toMatchObject({ ok: true, version: '0.1.1', commit: 'dev' });
  } finally { await app.close(); }
});
