import { cp, mkdir, readFile, realpath, readdir, rm, stat, writeFile, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { companionModels, shipsLibraryFile } from './bundleCompanions.mjs';
import { stripMapFooters } from './distHygiene.mjs';

// Preserve Node's module layout: native loaders, Fastify schemas and import.meta
// asset roots all keep their ordinary on-disk semantics. No install runs here.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const output = join(root, 'build', 'desktop');
const platform = `${process.platform}-${process.arch}`;
if (platform !== 'win32-x64') throw new Error(`Unsupported desktop target: ${platform}`);
// The bundle ships THIS Node as node.exe, and the memory store runs on its built-in SQLite (Node 24.15 or later).
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 24 || (nodeMajor === 24 && nodeMinor < 15)) {
  throw new Error(`Bundle with Node 24.15 or later (this is ${process.versions.node}): the memory store needs its built-in SQLite.`);
}
// The voice install's worker scripts, licences and notices ship beside the daemon: the daemon finds the runtime at
// <dist>/../voice-runtime (voiceRuntimeDir). A missing source stops the bundle here, before the old payload is touched.
const VOICE_SHIPPED = [
  ...['pocket.py', 'guardian.py', 'local_only.py', 'worker_metrics.py', 'asr-sherpa.py', 'unpack.py'].map(name => `packages/daemon/voice-runtime/${name}`),
  'THIRD_PARTY_NOTICES.md',
  'licenses/CC-BY-4.0.txt', 'licenses/CC0-1.0.txt', 'licenses/nemotron/Notice', 'licenses/nemotron/NVIDIA-Open-Model-License.txt',
  'licenses/pocket-tts/LICENSE', 'licenses/pocket-tts/PROHIBITED-USE.md', 'licenses/onnxruntime/LICENSE', 'licenses/python/LICENSE.txt',
];
const voiceMissing = VOICE_SHIPPED.filter(file => !existsSync(join(root, file)));
if (voiceMissing.length) throw new Error(`The voice install would ship without: ${voiceMissing.join(', ')}. Restore them, then bundle.`);
// The daemon's dist imports @nakama/contracts from ITS dist: a contracts dist older than its source ships a payload
// whose daemon dies at its first import, and the window aborts with it (0xc0000409, 2026-11-17). Build contracts first.
async function newest(directory, take) {
  let time = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) time = Math.max(time, await newest(file, take));
    else if (take(entry.name)) time = Math.max(time, (await stat(file)).mtimeMs);
  }
  return time;
}
const contracts = join(root, 'packages', 'contracts');
const contractsSource = await newest(join(contracts, 'src'), n => n.endsWith('.ts') && !n.endsWith('.test.ts'));
const contractsBuilt = existsSync(join(contracts, 'dist')) ? await newest(join(contracts, 'dist'), n => n.endsWith('.js')) : 0;
if (contractsBuilt < contractsSource) {
  throw new Error('packages/contracts/dist is older than its source: run `pnpm build:daemon` (it builds contracts first), then bundle.');
}
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const packages = new Map();
const rootSlots = new Map();
async function dependencySource(name, from) {
  const req = createRequire(join(from, 'package.json'));
  let source;
  for (const search of req.resolve.paths('__package_lookup__') ?? []) {
    try { source = await realpath(join(search, name)); break; } catch { /* next search root */ }
  }
  if (!source) throw new Error(`Missing installed production dependency: ${name}`);
  return source;
}
async function copyDependency(name, from, destination, ancestors = new Map()) {
  const source = await dependencySource(name, from);
  const req = createRequire(join(source, 'package.json'));
  if (ancestors.get(name) === source) return;
  // Hoist one version per package, nesting only conflicts. Deep duplicate trees
  // exceed Windows Installer's path limit, even when Node itself accepts them.
  const hoisted = !ancestors.has(name) && (!rootSlots.has(name) || rootSlots.get(name) === source);
  if (hoisted) rootSlots.set(name, source);
  const target = join(hoisted ? output : destination, 'node_modules', name);
  if (packages.get(target) === source) return;
  const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  await cp(source, target, { recursive: true, dereference: true, filter: path => {
    const parts = relative(source, path).split(/[\\/]/);
    return !parts.includes('node_modules') && !parts.includes('.git')
      && !path.endsWith('.pdb')
      && !(parts[0] === 'prebuilds' && parts[1] && parts[1] !== platform);
  } });
  packages.set(target, source);
  const visible = new Map(hoisted ? [] : ancestors).set(name, source);
  for (const dep of Object.keys(manifest.dependencies ?? {})) {
    await copyDependency(dep, source, target, visible);
  }
  for (const dep of Object.keys(manifest.optionalDependencies ?? {})) {
    // Optional dependencies are copied only if already installed for this host.
    if (req.resolve.paths(dep)?.some(path => existsSync(join(path, dep)))) {
      await copyDependency(dep, source, target, visible);
    }
  }
}
const daemon = join(root, 'packages', 'daemon');
const manifest = JSON.parse(await readFile(join(daemon, 'package.json'), 'utf8'));
for (const name of Object.keys(manifest.dependencies)) rootSlots.set(name, await dependencySource(name, daemon));
// The test support (`src/testSupport/`: the test persona and the doubles) is test code only: it never ships, even though tsc emits it into dist.
const TEST_ONLY_DIST = /^[\\/]testSupport(?:[\\/]|$)/;
await cp(join(daemon, 'dist'), join(output, 'packages/daemon/dist'), { recursive: true, filter: p => !p.endsWith('.map') && !TEST_ONLY_DIST.test(p.slice(join(daemon, 'dist').length)) });
const stampPath = join(output, 'packages/daemon/dist/build-commit.json');
// A previous stamp copied from dist must not survive an uncommitted build.
await rm(stampPath, { force: true });
const workingTree = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: root, encoding: 'utf8' });
if (workingTree.trim()) {
  console.log('Daemon build has uncommitted changes; commit stamp omitted (dev).');
} else {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Cannot stamp daemon: invalid git commit');
  await writeFile(stampPath, JSON.stringify({ commit }));
}
await writeFile(join(output, 'packages/daemon/package.json'), JSON.stringify({ type: 'module' }));
const noPythonCache = path => !path.split(/[\\/]/).includes('__pycache__') && !path.endsWith('.pyc');
await cp(join(daemon, 'voice-runtime'), join(output, 'packages/daemon/voice-runtime'), { recursive: true, filter: noPythonCache });
await cp(join(root, 'licenses'), join(output, 'licenses'), { recursive: true });
await copyFile(join(root, 'THIRD_PARTY_NOTICES.md'), join(output, 'THIRD_PARTY_NOTICES.md'));
const voiceLost = VOICE_SHIPPED.filter(file => !existsSync(join(output, file)));
if (voiceLost.length) throw new Error(`The payload lost voice files while copying: ${voiceLost.join(', ')}`);
await cp(join(root, 'packages/ui/dist'), join(output, 'packages/ui/dist'), { recursive: true, filter: p => !p.endsWith('.map') });
// The maps stay behind, so the footers that name them go too: the payload's own code points at no missing file.
const footers = stripMapFooters(join(output, 'packages/daemon/dist')) + stripMapFooters(join(output, 'packages/ui/dist'));
for (const name of Object.keys(manifest.dependencies)) await copyDependency(name, daemon, output);
for (const [target, source] of packages) {
  const original = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
  for (const name of Object.keys(original.dependencies ?? {})) {
    const expected = JSON.parse(await readFile(join(await dependencySource(name, source), 'package.json'), 'utf8'));
    const actualSource = await dependencySource(name, target);
    if (!actualSource.startsWith(output + sep)) throw new Error(`Dependency escaped payload: ${name}`);
    const actual = JSON.parse(await readFile(join(actualSource, 'package.json'), 'utf8'));
    if (expected.name !== actual.name || expected.version !== actual.version) {
      throw new Error(`Packaged dependency resolution mismatch: ${original.name} -> ${name}`);
    }
  }
}
await copyFile(process.execPath, join(output, 'node.exe'));
await copyFile(join(root, 'packages/daemon/desktop-daemon.mjs'), join(output, 'desktop-daemon.mjs'));
const nodeLicense = join(dirname(await realpath(process.execPath)), 'LICENSE');
await copyFile(nodeLicense, join(output, 'NODE-LICENSE'));
// Only versioned starter content is eligible; never copy local registries/cache. Nakama ships no persona (2026-12-07).
// Authoring-only files (Blender source) stay in the repo and never ship: shipsLibraryFile is the one rule.
const tracked = execFileSync('git', ['ls-files', '-z', '--', 'library'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean).filter(shipsLibraryFile);
// Each companion's built model is gitignored: copy it beside its tracked files, or fail here (NAK-LOAD-001).
const assets = [...tracked, ...await companionModels(root, tracked)];
for (const file of assets) {
  const target = join(output, file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(root, file), target);
}
async function inventory(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await inventory(file));
    else if (entry.name.endsWith('.node')) files.push(relative(output, file).replaceAll('\\', '/'));
  }
  return files;
}
const nativeAddons = await inventory(output);
await writeFile(join(output, 'bundle-manifest.json'), JSON.stringify({ node: process.version, platform, packages: packages.size, nativeAddons }, null, 2));
console.log(`Desktop payload: ${packages.size} production packages; ${nativeAddons.length} native addons; Node ${process.version}; ${footers} map footers stripped`);
