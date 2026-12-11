/**
 * No helper, Brain or Data pass is handed the chat store's lines (a review named
 * `stream/chat/store.ts`'s "forensic JSONL" as the one raw copy left). Read on 065eaf2b: the chat store has written no file
 * since the one memory store (`memory/record/oneStore.test.ts` pins its source names no writer); what it keeps is an in-memory ring
 * whose raw lines (a link line's words included) are read by the desk's chat route only. This pins both: no file, and
 * no road from the ring to a CLI. A new importer of `stream/chat/store.ts`, or a new reader of its ring, turns this red.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const SRC = resolve(__dirname, '..', '..');
const STORE = join(SRC, 'stream', 'chat', 'store.ts');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' || name === '__fixtures__' ? [] : sources(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts') ? [p] : [];
  });
}
/** Every relative specifier a file names (`from`, `import()`, `require()`), resolved to a `.ts` path. */
function imports(file: string): Array<{ target: string; typeOnly: boolean; names: string }> {
  const src = readFileSync(file, 'utf8');
  const out: Array<{ target: string; typeOnly: boolean; names: string }> = [];
  const re = /import\s+(type\s+)?([^'";]*?)\s*from\s*['"](\.[^'"]+)['"]|(?:import|require)\(\s*['"](\.[^'"]+)['"]\s*\)|export\s+(type\s+)?[^'";]*?from\s*['"](\.[^'"]+)['"]/g;
  for (const m of src.matchAll(re)) {
    const spec = m[3] ?? m[4] ?? m[6]!;
    const base = resolve(dirname(file), spec).replace(/\.js$/, '');
    const target = [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((p) => existsSync(p)) ?? base;
    out.push({ target, typeOnly: !!(m[1] ?? m[5]), names: m[2] ?? '' });
  }
  return out;
}
const rel = (p: string): string => relative(SRC, p).split(sep).join('/');

describe('the chat store\'s lines reach no CLI', () => {
  it('the chat store writes no file of its own: there is no JSONL to hand anyone', () => {
    const src = readFileSync(STORE, 'utf8');
    for (const word of ['node:fs', 'appendFile', 'writeFile', 'createWriteStream', '.jsonl']) expect(src, word).not.toContain(word);
  });

  it('its importers are the composition root and the desk; the record takes a type only; no helper, Brain or Data module', () => {
    const importers = sources(SRC).flatMap((file) => imports(file).filter((i) => i.target === STORE).map((i) => ({ file: rel(file), typeOnly: i.typeOnly, names: i.names.replace(/\s+/g, ' ') })));
    expect(importers.sort((a, b) => a.file.localeCompare(b.file))).toEqual([
      { file: 'index.ts', typeOnly: false, names: '{ ChatStore }' },
      { file: 'memory/record/moderationMarks.ts', typeOnly: true, names: '{ VisibilityAudit }' },
      { file: 'memory/record/recorder.ts', typeOnly: true, names: '{ VisibilityAudit }' },
      { file: 'server/http.ts', typeOnly: true, names: '{ ChatStore }' },
      { file: 'server/routes/chat.ts', typeOnly: true, names: '{ ChatStore }' },
    ]);
    for (const i of importers) expect(i.file, 'a helper, Brain or Data module').not.toMatch(/^(brain\/(?!agents\/)|memory\/secondBrain\/|avatar\/(?!species\/)|memory\/notebook\/|personas\/|cli\/|memory\/knowledge\/|memory\/[^/]+$)/);
  });

  it('the composition root hands the store to the desk and the self-check only, never its ring to a seat', () => {
    const index = readFileSync(join(SRC, 'index.ts'), 'utf8');
    const uses = [...index.matchAll(/chatStore(\.[A-Za-z]+)?/g)].map((m) => m[1] ?? '(the store)');
    expect([...new Set(uses)].sort()).toEqual(['(the store)', '.isHidden', '.push', '.refused', '.restoreMarks']);
    // The ring's readers: the desk's chat route (and its self-check, which shares the route's deps), nothing else.
    const ringReaders = sources(SRC).filter((f) => f !== STORE && /\b(?:store|chatStore|chat)\.(?:recent|retained)\(/.test(readFileSync(f, 'utf8')));
    expect(ringReaders.map(rel).sort()).toEqual(['server/routes/chat.ts']);
  });
});
