// What a build ships is only what that build emitted, and the payload carries no map footer.
// cleanDist: a package's build empties its dist first, so a file tsc emitted for an old folder layout never stays
// beside the new one.
// stripMapFooter: the bundle drops the .map files, so the footer that points at one goes too.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const MAP_FOOTER = /(?:\r?\n)?(?:\/\/# sourceMappingURL=[^\r\n]*|\/\*# sourceMappingURL=[^\r\n]*?\*\/)\s*$/;
const FOOTED = /\.(?:m?js|cjs|css)$/;

export function stripMapFooter(text) {
  const match = MAP_FOOTER.exec(text);
  if (!match) return text;
  const eol = match[0].startsWith('\r\n') ? '\r\n' : match[0].startsWith('\n') ? '\n' : '';
  return text.slice(0, match.index) + eol;
}

export function stripMapFooters(directory) {
  let stripped = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) stripped += stripMapFooters(file);
    else if (FOOTED.test(entry.name)) {
      const text = readFileSync(file, 'utf8');
      const clean = stripMapFooter(text);
      if (clean !== text) { writeFileSync(file, clean); stripped++; }
    }
  }
  return stripped;
}

export function cleanDist(packageDir) {
  const root = resolve(packageDir);
  if (!existsSync(join(root, 'package.json'))) throw new Error(`cleanDist: ${root} is not a package (no package.json)`);
  rmSync(join(root, 'dist'), { recursive: true, force: true });
}
