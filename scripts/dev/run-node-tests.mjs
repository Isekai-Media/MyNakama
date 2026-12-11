#!/usr/bin/env node
/**
 * Runs every `*.test.mjs` under scripts/ and tools/ through `node --test`, so the root `pnpm test`
 * covers the build, film, companion and world tools as well as the packages. No dependency: node:test only.
 * A file is left out only by name in EXCLUDED, with its reason; never by a narrower glob.
 */
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEST_ROOTS = ['scripts', 'tools'];
const TEST_SUFFIX = '.test.mjs';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', 'target']);

/** Repo-relative (forward-slash) paths of tests that cannot run headless, each with its reason. Empty today. */
export const EXCLUDED = new Map([]);

/** Every `*.test.mjs` below `dir`, depth first, skipping build and module folders. */
function walk(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) found.push(...walk(path)); }
    else if (entry.isFile() && entry.name.endsWith(TEST_SUFFIX)) found.push(path);
  }
  return found;
}

/** The test files to run, repo-relative with forward slashes, sorted; EXCLUDED removed. */
export function nodeTestFiles(root = ROOT) {
  return TEST_ROOTS.flatMap((top) => walk(join(root, top)))
    .map((path) => relative(root, path).split(sep).join('/'))
    .filter((path) => !EXCLUDED.has(path))
    .sort();
}

function main() {
  const files = nodeTestFiles();
  if (files.length === 0) {
    console.error(`run-node-tests: no *${TEST_SUFFIX} found under ${TEST_ROOTS.join(', ')}; refusing to pass on nothing.`);
    return 1;
  }
  console.log(`run-node-tests: ${files.length} file(s) under ${TEST_ROOTS.join(', ')}`);
  for (const file of files) console.log(`  ${file}`);
  for (const [file, why] of EXCLUDED) console.log(`  left out: ${file} (${why})`);
  const run = spawnSync(process.execPath, ['--test', ...files], { cwd: ROOT, stdio: 'inherit' });
  if (run.error) { console.error(`run-node-tests: ${run.error.message}`); return 1; }
  return run.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
