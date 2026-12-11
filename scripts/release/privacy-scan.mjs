#!/usr/bin/env node
// Release privacy scan: every tracked file (or every file, outside a git tree) is read for secrets, home paths,
// private addresses, desk ports, personal emails and the owner's private terms. It prints `file:line:kind` and never
// the matched text. A binary file reports `file:@byteOffset:kind`. Exit 0 when every hit is marked, 1 on any unmarked
// hit, 2 on a usage error. A zstd-compressed file is opened first and reports `file:zstd@offset:kind`; one this node
// cannot open is the unmarked kind `unscanned-compressed`. An email in a third-party notice (licenses/, LICENSE,
// NOTICE, AUTHORS) is marked, never hidden.
//
//   node scripts/release/privacy-scan.mjs --terms <terms.json> [--root <dir>] [--hits-only]
//
// The terms file stays OUTSIDE the repo. Its shape (every field optional):
//   { "users": [windows/unix user names], "emails": [...], "deskPorts": [numbers],
//     "terms": { "<kind>": ["literal", ...] },          // kind is a label you choose, e.g. "handle"
//     "allow": [{ "file": "path or path/prefix/", "kind": "<kind>", "reason": "why it may ship" }] }
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as zlib from 'node:zlib';

const GENERIC_USERS = new Set(['me', 'x', 'y', 'you', 'user', 'username', 'name', 'someone', 'sample', 'public', 'default',
  'all users', 'foo', 'bar', 'baz', 'test', 'tester', 'alice', 'bob', 'jane', 'john', 'demo', 'example', 'fake', 'owner',
  'streamer', 'runner', 'runneradmin', 'admin', 'administrator', 'nobody', 'node', 'appveyor', 'travis', 'vsts']);
const FAKE_VALUE = /fake|made-?up|fixture|example|dummy|test|placeholder|your[-_]|do-?not|not-?real|sample|secret|pass|hunter2|changeme|xxx|redacted|value|\$\{|<[^>]+>|^\*+$/i;
const TEST_FILE = /(^|\/)(__fixtures__|fixtures|__tests__|test|tests)\/|\.(test|spec|property\.test)\.[cm]?[jt]sx?$|_tests?\.rs$|\.live\.json$/;
const SAFE_EMAIL = /@(?:[\w-]+\.)*(?:example\.(?:com|org|net)|[\w-]+\.(?:example|invalid|test|local|localhost|internal))$|noreply@anthropic\.com$|users\.noreply\.github\.com$/i;
const NOTICE_FILE = /(^|\/)(licenses?|third[-_]party)\/|(^|\/)(LICEN[CS]E|NOTICE|AUTHORS|COPYING|ThirdPartyNotices)[^/]*$/i;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const IMAGE_TLD = /\.(png|jpe?g|svg|webp|gif|ico|avif)$/i;

const SECRET_PATTERNS = [
  /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,})/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bhf_[A-Za-z0-9]{30,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\boauth:[a-z0-9]{20,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+/g,
];
const SECRET_ASSIGNMENT = /(?:password|passwd|secret|token|api[_-]?key|apikey|client[_-]?secret|access[_-]?key)["']?\s*[:=]\s*["'`]([^"'`\s]{6,})["'`]/gi;
const HOME_PATH = /(?:\b[A-Za-z]:(?:\\\\|\\|\/)Users(?:\\\\|\\|\/)|(?<![\w.])\/home\/|(?<![\w.])\/Users\/)([A-Za-z0-9._-]+)/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PRIVATE_IP = /(?<![\d.])(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?![\d]|\.\d)(\/\d+)?/g;
const LOOPBACK_PORT = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})\b/g;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const termRegex = (t) => new RegExp(`(?<![A-Za-z0-9])${escape(t).replace(/\\?[ _-]/g, '[\\s_-]?').replace(/\//g, '[\\\\/]')}(?![A-Za-z0-9])`, 'gi');

export function loadTerms(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  return {
    users: new Set((raw.users ?? []).map((u) => u.toLowerCase())),
    emails: new Set((raw.emails ?? []).map((e) => e.toLowerCase())),
    deskPorts: new Set((raw.deskPorts ?? []).map(Number)),
    terms: Object.entries(raw.terms ?? {}).flatMap(([kind, list]) => list.map((t) => ({ kind, re: termRegex(t) }))),
    allow: raw.allow ?? [],
  };
}

/** Every detector over one file's text; yields { kind, index, mark } — never the matched text. */
export function detect(text, file, terms) {
  const out = [];
  const inTest = TEST_FILE.test(file);
  const add = (kind, index, mark) => out.push({ kind, index, mark });
  for (const re of SECRET_PATTERNS) for (const m of text.matchAll(re))
    add('secret', m.index, FAKE_VALUE.test(m[0]) ? 'self-describing fake' : inTest ? 'test-file literal' : undefined);
  for (const m of text.matchAll(SECRET_ASSIGNMENT))
    add('secret-assignment', m.index, FAKE_VALUE.test(m[1]) ? 'self-describing fake' : inTest ? 'test-file literal' : undefined);
  const userSpans = [];
  for (const m of text.matchAll(HOME_PATH)) {
    const user = m[1].toLowerCase();
    userSpans.push([m.index + m[0].length - m[1].length, m.index + m[0].length]);
    if (terms.users.has(user)) add('home-path', m.index);
    else if (!GENERIC_USERS.has(user)) add('home-path-other', m.index, inTest ? 'test-file literal' : undefined);
  }
  for (const m of text.matchAll(EMAIL)) {
    const e = m[0].toLowerCase();
    if (IMAGE_TLD.test(e)) continue;
    if (terms.emails.has(e)) add('email', m.index);
    else if (!SAFE_EMAIL.test(e)) add('email-other', m.index, NOTICE_FILE.test(file) ? 'third-party notice' : inTest ? 'test-file literal' : undefined);
  }
  for (const m of text.matchAll(PRIVATE_IP)) {
    const range = m[2] || /\.0$/.test(m[1]);
    add('lan-address', m.index, range ? 'range literal' : inTest ? 'test-file literal' : undefined);
  }
  for (const m of text.matchAll(LOOPBACK_PORT)) if (terms.deskPorts.has(Number(m[1]))) add('desk-port', m.index);
  // A term inside a home path's user segment is already that home-path hit; it is not counted twice.
  const inUser = (i) => userSpans.some(([s, e]) => i >= s && i < e);
  for (const { kind, re } of terms.terms) for (const m of text.matchAll(re)) if (!inUser(m.index)) add(kind, m.index);
  return out;
}

function listFiles(root) {
  try {
    return execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\0').filter(Boolean);
  } catch {
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
      d.name === '.git' || d.name === 'node_modules' ? [] : d.isDirectory() ? walk(join(dir, d.name)) : [relative(root, join(dir, d.name)).split(sep).join('/')]);
    return walk(root);
  }
}

const allowed = (file, kind, allow) => allow.find((a) => a.kind === kind && (file === a.file || (a.file.endsWith('/') && file.startsWith(a.file))));

export function scan(root, terms) {
  const rows = [];
  for (const file of listFiles(root)) {
    let buf;
    try { if (!statSync(join(root, file)).isFile()) continue; buf = readFileSync(join(root, file)); } catch { continue; }
    // A zstd file (Blender 4.2+ saves .blend compressed) is opened and scanned; a hit is located in the opened stream.
    let prefix = '';
    if (buf.subarray(0, 4).equals(ZSTD_MAGIC)) {
      try { buf = zlib.zstdDecompressSync(buf); prefix = 'zstd'; }
      catch { rows.push({ file, loc: '@0', kind: 'unscanned-compressed' }); continue; }
    }
    const binary = buf.subarray(0, 8192).includes(0);
    const text = buf.toString(binary ? 'latin1' : 'utf8');
    const lineStarts = binary ? null : [0];
    if (!binary) for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
    const where = (index) => {
      if (binary) return `${prefix}@${index}`;
      let lo = 0, hi = lineStarts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= index) lo = mid; else hi = mid - 1; }
      return String(lo + 1);
    };
    const seen = new Set();
    for (const h of detect(text, file, terms)) {
      const loc = where(h.index);
      const key = `${binary ? h.index : loc}:${h.kind}`;
      if (!binary && seen.has(key)) continue;
      seen.add(key);
      const a = allowed(file, h.kind, terms.allow);
      rows.push({ file, loc, kind: h.kind, mark: h.mark ?? (a ? `allowed: ${a.reason}` : undefined) });
    }
  }
  return rows;
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const termsFile = arg('--terms');
  if (!termsFile) { console.error('usage: privacy-scan.mjs --terms <terms.json> [--root <dir>] [--hits-only]'); return 2; }
  let terms;
  try { terms = loadTerms(termsFile); } catch (e) { console.error(`cannot read the terms file: ${e.code ?? 'invalid JSON'}`); return 2; }
  const rows = scan(arg('--root') ?? process.cwd(), terms);
  const hitsOnly = argv.includes('--hits-only');
  const counts = new Map();
  for (const r of rows) {
    const c = counts.get(r.kind) ?? { hits: 0, marked: 0, files: new Set() };
    r.mark ? c.marked++ : c.hits++;
    c.files.add(r.file);
    counts.set(r.kind, c);
    if (!r.mark) console.log(`${r.file}:${r.loc}:${r.kind}`);
    else if (!hitsOnly) console.log(`${r.file}:${r.loc}:${r.kind} [marked: ${r.mark}]`);
  }
  console.log('\nkind | unmarked hits | marked | files');
  let total = 0;
  for (const [kind, c] of [...counts].sort()) { console.log(`${kind} | ${c.hits} | ${c.marked} | ${c.files.size}`); total += c.hits; }
  console.log(`TOTAL unmarked hits: ${total}`);
  return total > 0 ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) process.exitCode = main(process.argv.slice(2));
