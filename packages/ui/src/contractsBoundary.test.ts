/**
 * The package boundary, UI side. The UI and the daemon share types through `@nakama/contracts` and through nothing
 * else: no UI file imports the daemon's source (which may carry Node into the browser bundle) or reads it from disk.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

/** Six tests play the daemon's own code against the UI's; they are the only crossings: its classes and speech rules
 *  (the two api tests), its AvatarBrain and companion prefs against the shipped renderer (the first-timer dance's
 *  end-to-end measure, and the event switches' per-event measure), its companion catalog over the tracked library
 *  against the picker and the desktop stage (the picker smoke test), and its persona-off line read word for word
 *  against the quick menu's copy (the menu model test), so the two packages never say it differently. */
const KNOWN_DAEMON_IMPORTS = [
  'api/avatarDay.test.ts',
  'api/utterance.test.ts',
  'avatar/renderer/renderer.eventSwitches.test.ts',
  'avatar/renderer/renderer.firstChatterDance.test.ts',
  'pages/DesktopPresenter.smoke.test.tsx',
  'pages/quickMenu/menuModel.test.ts',
];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

/**
 * Every module specifier a file imports, re-exports or reads by URL: a statement that starts a line (so the word "from"
 * inside a string or a pattern is never one), a bare side-effect import, a dynamic `import(...)`, and `new URL(...)`.
 */
function specifiers(text: string): string[] {
  const found: string[] = [];
  const patterns = [
    /^[ \t]*(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/gm,
    /^[ \t]*import\s*['"]([^'"]+)['"]/gm,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bnew URL\s*\(\s*['"]([^'"]+)['"]/g,
  ];
  for (const pattern of patterns) for (const hit of text.matchAll(pattern)) found.push(hit[1]!);
  return found;
}

const posix = (path: string): string => path.replaceAll('\\', '/');

describe('the package boundary', () => {
  it('no UI file imports or reads the daemon`s source', () => {
    const self = fileURLToPath(import.meta.url); // its own scan sample below names a crossing on purpose
    const crossing = sourceFiles(here)
      .filter((file) => file !== self)
      .filter((file) => specifiers(readFileSync(file, 'utf8')).some((s) => /(^|\/)daemon\/src\//.test(s)))
      .map((file) => posix(relative(here, file)))
      .sort();
    expect(crossing).toEqual(KNOWN_DAEMON_IMPORTS);
  });

  it('the scan itself sees a crossing when there is one', () => {
    const sample = [
      "import type { X } from '../../../daemon/src/x.ts';",
      "export { Y } from '../../daemon/src/y.ts';",
      "export * from '../daemon/src/all.ts';",
      'import {',
      '  A,',
      '  B,',
      "} from '../../daemon/src/multi.ts';",
      "import '../../daemon/src/side.ts';",
      "const y = await import('node:fs');",
      "const f = new URL('../../daemon/src/a.ts', import.meta.url);",
    ].join('\n');
    // Grouped by pattern: the from-statements in file order, then the bare import, the dynamic import and the URL.
    expect(specifiers(sample)).toEqual([
      '../../../daemon/src/x.ts', '../../daemon/src/y.ts', '../daemon/src/all.ts', '../../daemon/src/multi.ts',
      '../../daemon/src/side.ts', 'node:fs', '../../daemon/src/a.ts',
    ]);
  });
});
