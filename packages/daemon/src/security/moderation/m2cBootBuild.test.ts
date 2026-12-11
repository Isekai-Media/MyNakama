/** The m2cBoot guard: a real boot runs only on a build that exists and is current, else it names why it skips. */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootBuildProblem } from './m2cBootBuild.js';

let root = '';
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); root = ''; });

const OLD = new Date('2026-01-01T00:00:00Z'), NEW = new Date('2026-01-02T00:00:00Z');
function file(path: string, at: Date): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, '');
  utimesSync(path, at, at);
}
/** A daemon and a contracts package side by side, the daemon's `node_modules/@nakama/contracts` pointing at it. */
function tree(opts: { daemonDist?: Date; contractsDist?: Date; daemonSrc?: Date; contractsSrc?: Date; testSrc?: Date }) {
  root = mkdtempSync(join(tmpdir(), 'm2c-build-'));
  const daemon = join(root, 'daemon'), contracts = join(root, 'contracts');
  file(join(daemon, 'src', 'index.ts'), opts.daemonSrc ?? OLD);
  file(join(contracts, 'src', 'cli.ts'), opts.contractsSrc ?? OLD);
  if (opts.testSrc) file(join(daemon, 'src', 'deep', 'x.test.ts'), opts.testSrc);
  if (opts.daemonDist) file(join(daemon, 'dist', 'index.js'), opts.daemonDist);
  if (opts.contractsDist) file(join(contracts, 'dist', 'cli.js'), opts.contractsDist);
  mkdirSync(join(daemon, 'node_modules', '@nakama'), { recursive: true });
  return { daemon, contracts };
}

describe('bootBuildProblem', () => {
  it('a current build of both packages: no problem', () => {
    const t = tree({ daemonDist: NEW, contractsDist: NEW });
    expect(bootBuildProblem(t.daemon, t.contracts)).toBeNull();
  });

  it('no daemon dist: named, with how to build', () => {
    const t = tree({ contractsDist: NEW });
    expect(bootBuildProblem(t.daemon, t.contracts)).toMatch(/daemon.*no build.*dist[\\/]index\.js/);
    expect(bootBuildProblem(t.daemon, t.contracts)).toMatch(/build/);
  });

  it('no contracts dist: named (the daemon dist imports it)', () => {
    const t = tree({ daemonDist: NEW });
    expect(bootBuildProblem(t.daemon, t.contracts)).toMatch(/contracts.*no build/);
  });

  it('a source newer than its build: stale, per package', () => {
    const d = tree({ daemonDist: OLD, contractsDist: NEW, daemonSrc: NEW });
    expect(bootBuildProblem(d.daemon, d.contracts)).toMatch(/daemon.*stale/);
    rmSync(root, { recursive: true, force: true });
    const c = tree({ daemonDist: NEW, contractsDist: OLD, contractsSrc: NEW });
    expect(bootBuildProblem(c.daemon, c.contracts)).toMatch(/contracts.*stale/);
  });

  it('a test file is not built, so a newer test never makes the build stale', () => {
    const t = tree({ daemonDist: OLD, contractsDist: OLD, testSrc: NEW });
    expect(bootBuildProblem(t.daemon, t.contracts)).toBeNull();
  });
});
