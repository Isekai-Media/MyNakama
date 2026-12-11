/**
 * The precondition of `m2cBoot.test.ts`: it boots the BUILT daemon (`dist/index.js`), and that build imports the
 * built `@nakama/contracts` (`dist/*.js`). The scoped test run builds neither, so the boot may only run when both
 * builds exist and no built source (a `.ts` outside `*.test.ts`, as the two tsconfigs say) is newer than its build.
 * Else the boot test skips and names why. Test-only; nothing in the daemon imports it.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const BOOT_BUILD_HOW = 'build both first: `pnpm --filter @nakama/contracts build && pnpm --filter @nakama/daemon build` '
  + '(in a junction worktree: `node packages/daemon/node_modules/typescript/bin/tsc -p packages/contracts`, then the same with `-p packages/daemon`)';

/** Newest mtime (ms) of the files under `dir` that `keep` accepts; 0 when there are none. */
function newest(dir: string, keep: (name: string) => boolean): number {
  if (!existsSync(dir)) return 0;
  let max = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) max = Math.max(max, newest(path, keep));
    else if (keep(entry.name)) max = Math.max(max, statSync(path).mtimeMs);
  }
  return max;
}

const isBuiltSource = (name: string) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts');
const isBuiltJs = (name: string) => name.endsWith('.js');

/** Why the built daemon cannot be booted for real, or null when both builds exist and are current. */
export function bootBuildProblem(daemonDir: string, contractsDir: string): string | null {
  for (const [name, dir, entry] of [['daemon', daemonDir, join('dist', 'index.js')], ['contracts', contractsDir, 'dist']] as const) {
    if (!existsSync(join(dir, entry))) return `${name}: no build (${entry} is missing); ${BOOT_BUILD_HOW}`;
    const built = newest(join(dir, 'dist'), isBuiltJs);
    if (built === 0) return `${name}: no build (dist holds no .js); ${BOOT_BUILD_HOW}`;
    if (newest(join(dir, 'src'), isBuiltSource) > built) return `${name}: the build is stale (a source is newer than dist); ${BOOT_BUILD_HOW}`;
  }
  return null;
}
