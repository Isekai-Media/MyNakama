import { readFileSync } from 'node:fs';

export const DAEMON_VERSION = '0.1.0';

/** Only the desktop bundler writes this adjacent stamp. Source/dev runs remain explicitly dev. */
export function readBuildCommit(read = () => readFileSync(new URL('./build-commit.json', import.meta.url), 'utf8')): string {
  try {
    const { commit } = JSON.parse(read()) as { commit?: unknown };
    return typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit) ? commit : 'dev';
  } catch { return 'dev'; }
}

export const DAEMON_COMMIT = readBuildCommit();
