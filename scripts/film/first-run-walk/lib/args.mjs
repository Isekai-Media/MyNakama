// The walk's arguments: which build it runs (the repo's source or a packaged payload), which profiles it walks, and
// where its pictures go. Nothing here names a port: every port is a free one picked at start, never 3737.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WHO = ['desktop', 'streamer'];

export const USAGE = `usage:
  node scripts/film/first-run-walk/walk.mjs --from source            the daemon from the repo's source, the ui built into scratch
  node scripts/film/first-run-walk/walk.mjs --from payload <dir>     the packaged payload (build/desktop), as bundle-smoke runs it
options:
  --who desktop|streamer   walk one profile only (default: both, desktop first)
  --shots <dir>            where the pictures go (default: %TEMP%\\nakama-overnight-shots\\N1)
  --ui-dist <dir>          source only: serve this ui build instead of building one into scratch`;

export function parseArgs(argv, { tmp = tmpdir() } = {}) {
  const out = { from: null, payload: null, who: [...WHO], shots: join(tmp, 'nakama-overnight-shots', 'N1'), uiDist: null };
  const value = (i, flag) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value\n${USAGE}`);
    return v;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--from') {
      out.from = value(i, flag); i += 1;
      if (out.from === 'payload') {
        const dir = argv[i + 1];
        if (dir === undefined || dir.startsWith('--')) throw new Error(`--from payload <dir> needs the payload folder\n${USAGE}`);
        out.payload = dir; i += 1;
      } else if (out.from !== 'source') {
        throw new Error(`--from is source or payload <dir>, not ${out.from}\n${USAGE}`);
      }
    } else if (flag === '--who') {
      const who = value(i, flag); i += 1;
      if (!WHO.includes(who)) throw new Error(`--who is desktop or streamer, not ${who}`);
      out.who = [who];
    } else if (flag === '--shots') {
      out.shots = value(i, flag); i += 1;
    } else if (flag === '--ui-dist') {
      out.uiDist = value(i, flag); i += 1;
    } else {
      throw new Error(`unknown argument ${flag}\n${USAGE}`);
    }
  }
  if (!out.from) throw new Error(`--from is required\n${USAGE}`);
  return out;
}
