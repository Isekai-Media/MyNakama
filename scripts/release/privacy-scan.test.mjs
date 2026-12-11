// The privacy scanner's test. Plain Node: `node --test scripts/release/privacy-scan.test.mjs`.
// Each kind is planted in a temp tree (no git, so the scanner walks it) and must be found by file:line:kind, with the
// planted value never printed. Every planted value is built at run time, so this file itself scans clean.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';

const SCANNER = fileURLToPath(new URL('./privacy-scan.mjs', import.meta.url));
const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const j = (...parts) => parts.join('');
const V = {
  user: j('plant', 'eduser'),
  email: j('planted.person', '@', 'mailbox.zz'),
  handle: j('zz_planted', '_handle'),
  realName: j('Plantia ', 'Nameson'),
  machine: j('PLANT', '-PC-01'),
  workspace: j('vault', '/Planted'),
  port: 45678,
  ghToken: j('gh', 'p_', 'Q7wR2tY9uI4oP1aS6dF3gH8jK5lZ0xC2vB7n'),
  awsKey: j('AK', 'IA', 'Q7WR2TY9UI4OP1AS'),
  pem: j('-----BEGIN ', 'RSA PRIVATE KEY-----'),
  realPass: j('Zq8', '!mW4rT'),
  lanIp: ['192', '168', '7', '23'].join('.'),
  otherUser: j('kar', 'ina'),
};
const homePath = (user) => j('C:', '\\', 'Users', '\\', user, '\\Desktop');

function plant(files, terms = {}) {
  const root = mkdtempSync(join(tmpdir(), 'privacy-scan-test-'));
  roots.push(root);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), body);
  }
  const termsFile = join(root, '..', `${root.split(/[\\/]/).pop()}-terms.json`);
  roots.push(termsFile);
  writeFileSync(termsFile, JSON.stringify({
    users: [V.user], emails: [V.email], deskPorts: [V.port],
    terms: { handle: [V.handle], 'real-name': [V.realName], machine: [V.machine], workspace: [V.workspace] }, ...terms,
  }));
  return { root, termsFile };
}
const run = ({ root, termsFile }, extra = []) => {
  const r = spawnSync(process.execPath, [SCANNER, '--terms', termsFile, '--root', root, ...extra], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
};
const assertNoValue = (out) => {
  for (const [k, v] of Object.entries(V)) assert.ok(!out.includes(String(v)) || k === 'port', `value of ${k} printed`);
};

test('every kind planted in one tree is found at file:line:kind, and no value is printed', () => {
  const tree = plant({
    'src/config.ts': [
      `const home = '${homePath(V.user).replace(/\\/g, '\\\\')}';`,           // 1 home-path
      `// contact ${V.email}`,                                                  // 2 email
      `const who = '${V.handle}';`,                                             // 3 handle
      `// by ${V.realName}`,                                                    // 4 real-name
      `const host = '${V.machine}';`,                                           // 5 machine
      `const notes = '../${V.workspace}/x.md';`,                                // 6 workspace
      `fetch('http://127.0.0.1:${V.port}/api');`,                               // 7 desk-port
      `const t = '${V.ghToken}';`,                                              // 8 secret
      `const k = '${V.awsKey}';`,                                               // 9 secret
      V.pem,                                                                     // 10 secret
      `const cfg = { password: '${V.realPass}' };`,                              // 11 secret-assignment
      `const lan = 'http://${V.lanIp}:80';`,                                     // 12 lan-address
      `const other = '${homePath(V.otherUser).replace(/\\/g, '\\\\')}';`,       // 13 home-path-other
    ].join('\n'),
    'assets/model.bin': Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(`${homePath(V.user)}\0`, 'latin1')]),
  });
  const { code, out } = run(tree);
  assert.equal(code, 1);
  const expect = [
    [1, 'home-path'], [2, 'email'], [3, 'handle'], [4, 'real-name'], [5, 'machine'], [6, 'workspace'], [7, 'desk-port'],
    [8, 'secret'], [9, 'secret'], [10, 'secret'], [11, 'secret-assignment'], [12, 'lan-address'], [13, 'home-path-other'],
  ];
  for (const [line, kind] of expect) assert.match(out, new RegExp(`^src/config\\.ts:${line}:${kind}$`, 'm'), `${kind} at line ${line}`);
  assert.match(out, /^assets\/model\.bin:@4:home-path$/m, 'a binary hit reports its byte offset');
  assert.match(out, /TOTAL unmarked hits: 14$/m);
  assertNoValue(out);
});

test('fixture-shaped fakes and generic placeholders are marked, not hits; a clean tree exits 0', () => {
  const tree = plant({
    'src/a.ts': [
      `const t = '${j('sk', '-THIS-IS-A-MADE-UP-TOKEN-VALUE')}';`,
      `const cfg = { password: '${j('your-sb', '-ws-password')}' };`,
      `const p = '${homePath('me').replace(/\\/g, '\\\\')}';`,
      `const range = '${['10', '0', '0', '0'].join('.')}/8';`,
      `// ${j('someone', '@', 'example.com')}`,
      'const icon = "128x128@2x.png";',
    ].join('\n'),
    'src/b.test.ts': `const cfg = { token: '${V.realPass}' };`,
  });
  const { code, out } = run(tree);
  assert.equal(code, 0, out);
  assert.match(out, /^src\/a\.ts:1:secret \[marked: self-describing fake\]$/m);
  assert.match(out, /^src\/a\.ts:2:secret-assignment \[marked: self-describing fake\]$/m);
  assert.match(out, /^src\/a\.ts:4:lan-address \[marked: range literal\]$/m);
  assert.match(out, /^src\/b\.test\.ts:1:secret-assignment \[marked: test-file literal\]$/m);
  assert.doesNotMatch(out, /a\.ts:3:/, 'a generic user name is not a hit');
  assert.doesNotMatch(out, /a\.ts:[56]:/, 'example.com and @2x images are not emails');
  assert.match(out, /TOTAL unmarked hits: 0$/m);
  assertNoValue(out);
});

test('an allow entry in the terms file marks a hit with its reason; --hits-only hides marked rows', () => {
  const tree = plant({ 'src/guard.rs': `// guard marker ${V.handle}` },
    { allow: [{ file: 'src/', kind: 'handle', reason: 'the guard that proves no desk path ships' }] });
  const { code, out } = run(tree);
  assert.equal(code, 0);
  assert.match(out, /^src\/guard\.rs:1:handle \[marked: allowed: the guard that proves no desk path ships\]$/m);
  const quiet = run(tree, ['--hits-only']);
  assert.doesNotMatch(quiet.out, /guard\.rs/);
  assertNoValue(out);
});

test('a zstd-compressed file is opened and its hit located in the opened stream; a third-party notice email is marked', { skip: !zlib.zstdCompressSync && 'this node has no zstd' }, () => {
  const inner = Buffer.concat([Buffer.from('BLENDER17-01\0\0', 'latin1'), Buffer.from(`${homePath(V.user)}\0`, 'latin1')]);
  const tree = plant({
    'worlds/room.blend': zlib.zstdCompressSync(inner),
    'licenses/somelib/AUTHORS': `A. Coder <${j('a.coder', '@', 'somelib.zz')}>`,
  });
  const { code, out } = run(tree);
  assert.equal(code, 1);
  assert.match(out, /^worlds\/room\.blend:zstd@14:home-path$/m);
  assert.match(out, /^licenses\/somelib\/AUTHORS:1:email-other \[marked: third-party notice\]$/m);
  assert.match(out, /TOTAL unmarked hits: 1$/m);
  assertNoValue(out);
});

test('a user name that is also a term counts once inside a home path, and as its term elsewhere', () => {
  const tree = plant({ 'a.txt': `${homePath(V.user)}\nsigned ${V.user}` }, { terms: { 'user-name': [V.user] } });
  const { out } = run(tree);
  assert.match(out, /^a\.txt:1:home-path$/m);
  assert.doesNotMatch(out, /^a\.txt:1:user-name$/m);
  assert.match(out, /^a\.txt:2:user-name$/m);
  assertNoValue(out);
});

test('a zstd file this node cannot open is an unmarked unscanned-compressed hit', () => {
  const tree = plant({ 'broken.blend': Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3]) });
  const { code, out } = run(tree);
  assert.equal(code, 1);
  assert.match(out, /^broken\.blend:@0:unscanned-compressed$/m);
});

test('no --terms is a usage error (exit 2), and a broken terms file names no content', () => {
  assert.equal(spawnSync(process.execPath, [SCANNER], { encoding: 'utf8' }).status, 2);
  const tree = plant({ 'a.txt': 'x' });
  writeFileSync(tree.termsFile, `{ "users": ["${V.user}" `);
  const { code, out } = run(tree);
  assert.equal(code, 2);
  assertNoValue(out);
});
