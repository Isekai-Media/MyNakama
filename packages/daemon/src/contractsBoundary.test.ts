/**
 * The package boundary, daemon side. The daemon and the UI share types through `@nakama/contracts` and through
 * nothing else: no daemon file reaches into the UI's source, and a contracts module imports only other contracts
 * modules, so it stays loadable in a browser and in Node alike.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const contractsSrc = resolve(here, '../../contracts/src');

/** No daemon file imports the UI's source: the phrase chunker they share lives in contracts (`ttsChunker.ts`). */
const KNOWN_UI_IMPORTS: string[] = [];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (name.endsWith('.ts')) out.push(path);
  }
  return out;
}

/**
 * Every module specifier a file imports or re-exports from: a statement that starts a line (so the word "from"
 * inside a string or a pattern is never one), a bare side-effect import, and a dynamic `import(...)`.
 */
function specifiers(text: string): string[] {
  const found: string[] = [];
  const patterns = [
    /^[ \t]*(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/gm,
    /^[ \t]*import\s*['"]([^'"]+)['"]/gm,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) for (const hit of text.matchAll(pattern)) found.push(hit[1]!);
  // A non-literal `import(NAME)` (comments allowed before the name) counts the string constant NAME is declared with.
  for (const hit of text.matchAll(/\bimport\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*([A-Za-z_$][\w$]*)\s*[,)]/g)) {
    const declared = new RegExp(`\\b(?:const|let|var)\\s+${hit[1]!.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=\\s*['"\`]([^'"\`]+)['"\`]`).exec(text);
    if (declared) found.push(declared[1]!);
  }
  return found;
}

const posix = (path: string): string => path.replaceAll('\\', '/');

describe('the package boundary', () => {
  it('no daemon file imports the UI`s source', () => {
    const crossing = sourceFiles(here)
      .filter((file) => specifiers(readFileSync(file, 'utf8')).some((s) => /(^|\/)ui\/src\//.test(s)))
      .map((file) => posix(relative(here, file)));
    expect(crossing).toEqual(KNOWN_UI_IMPORTS);
  });

  it('a contracts module imports only other contracts modules', () => {
    // A contracts test file is not a contracts module: the package's build excludes it (`**/*.test.ts`), so it never
    // ships to a browser, and it imports its test runner.
    const files = sourceFiles(contractsSrc).filter((file) => !file.endsWith('.test.ts'));
    expect(files.length).toBeGreaterThan(0);
    const outside = files.flatMap((file) =>
      specifiers(readFileSync(file, 'utf8'))
        .filter((s) => !/^\.\/[A-Za-z]+\.js$/.test(s))
        .map((s) => `${posix(relative(contractsSrc, file))} imports ${s}`));
    expect(outside).toEqual([]);
  });

  it('the scan itself sees a crossing and an outside import when there is one', () => {
    expect(specifiers("import { x } from '../../../ui/src/avatar/x.ts';\nconst y = await import('node:fs');\nexport type { Z } from './z.js';"))
      .toEqual(['../../../ui/src/avatar/x.ts', './z.js', 'node:fs']);
  });
});
