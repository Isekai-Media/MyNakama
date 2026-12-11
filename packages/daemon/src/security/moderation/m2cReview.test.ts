/**
 * Security's pins on M2c (2c89ef6). Copy unchanged to
 *   packages/daemon/src/security/moderation/m2cReview.test.ts
 * Run: packages/daemon/node_modules/.bin/vitest run --no-cache src/security/moderation/m2cReview.test.ts
 * Expected on 2c89ef6: ONE red ("the audit's actor word ..."); the rest green and worth keeping.
 * The Rust pins read source (no Cargo, no native window): they pin ORDER and SOURCE OF TEXT, not the dialog itself.
 */
import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModerationAuditFile, createModerationLogSink } from './logSink.js';
import { createModerationGate, signModeration } from './gate.js';
import { MODERATION_ACTIONS } from './actions.js';

const root = new URL('../../../../../', import.meta.url);
const text = (path: string) => readFileSync(new URL(path, root), 'utf8');
const scratch = () => { const dir = join(tmpdir(), 'nakama-sec-m2c', randomUUID()); mkdirSync(dir, { recursive: true }); return dir; };
const secret = new Uint8Array(32).fill(7);
const ban = { action: 'ban', platform: 'twitch', targetName: 'spambot9', targetId: '1001', confirmed: true };

describe('item 3: what the audit calls the author of a signed request', () => {
  it('the audit\'s actor word does not claim a human click (RED on 2c89ef6: it still says "desk-click")', async () => {
    const data = scratch();
    const published: { entry: { actor: string } }[] = [];
    const sink = createModerationLogSink({ logger: { info: vi.fn(), warn: vi.fn() }, bus: { publish: e => published.push(e as never) }, audit: createModerationAuditFile({ NAKAMA_DATA_DIR: data }) });
    const gate = createModerationGate({ secret, execute: async () => ({ ok: true }), log: sink.write, auditDown: sink.auditDown });
    await gate.handle({ request: ban, proof: signModeration(secret, ban, { nonce: 'n1', expiresAt: Date.now() + 5000 }) });
    const dir = join(data, 'logs', 'moderation');
    const lines = readdirSync(dir).flatMap(f => readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean));
    expect(lines).toHaveLength(1);
    // A valid unspent proof from the shell is all the gate knows. A page script gets the same word today (the seat's native test).
    expect(JSON.parse(lines[0]!).actor).toBe('shell-signed');
    expect(published[0]!.entry.actor).toBe('shell-signed');
  });
});

describe('item 2: the boot probe, characterised (green, keep)', () => {
  it('creates one zero-byte file for the day, a click appends to that same file, a second boot adds none', async () => {
    const data = scratch();
    const dir = join(data, 'logs', 'moderation');
    const boot = () => createModerationLogSink({ logger: { info: vi.fn(), warn: vi.fn() }, bus: { publish: vi.fn() }, audit: createModerationAuditFile({ NAKAMA_DATA_DIR: data }) });
    const first = boot();
    expect(readdirSync(dir)).toHaveLength(1);
    expect(statSync(join(dir, readdirSync(dir)[0]!)).size).toBe(0);
    const gate = createModerationGate({ secret, execute: async () => ({ ok: true }), log: first.write, auditDown: first.auditDown });
    await gate.handle({ request: ban, proof: signModeration(secret, ban, { nonce: 'n2', expiresAt: Date.now() + 5000 }) });
    boot(); boot();
    expect(readdirSync(dir)).toHaveLength(1);
    const body = readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8');
    expect(body.split('\n').filter(Boolean)).toHaveLength(1);
    expect(() => JSON.parse(body.split('\n')[0]!)).not.toThrow(); // the first line is a record, never a blank or partial one
  });
});

describe('item 1: R1 as built, pinned in the source (green, keep; the dialog itself is the streamer\'s first run)', () => {
  const source = text('src-tauri/src/moderation_signer.rs');
  const production = source.split('#[cfg(test)]')[0]!;
  const body = (name: string) => { const at = production.indexOf(`fn ${name}`); expect(at, name).toBeGreaterThan(-1); return production.slice(at); };

  it('order inside sign_with_confirmation: authorize, validate, try_lock, text, confirm, authorize again, nonce, clock, MAC', () => {
    const fn = body('sign_with_confirmation').split('\nfn ban_confirmation_text')[0]!;
    const at = (needle: RegExp, from = 0) => { const i = fn.slice(from).search(needle); expect(i, String(needle)).toBeGreaterThan(-1); return from + i; };
    const authorize1 = at(/Self::authorize\(label, ownership\)\?/);
    const validate = at(/validate\(request\)\?/, authorize1);
    const lock = at(/ban_pending\.try_lock\(\)/, validate);
    const textAt = at(/ban_confirmation_text\(request\)\?/, lock);
    const confirm = at(/confirm\(&text\)/, textAt);
    const authorize2 = at(/Self::authorize\(label, ownership\)\?/, confirm);
    const nonce = at(/getrandom::fill\(&mut nonce\)/, authorize2);
    const clock = at(/SystemTime::now\(\)/, nonce);
    const mac = at(/proof\(\s*&self\.secret,\s*request,/, clock);
    expect([authorize1, validate, lock, textAt, confirm, authorize2, nonce, clock, mac]).toEqual([...[authorize1, validate, lock, textAt, confirm, authorize2, nonce, clock, mac]].sort((a, b) => a - b));
    expect(fn).toMatch(/request\["action"\] == "ban"/);
    // the lock guard lives to the end of the function: it is bound, not a temporary
    expect(fn).toMatch(/let _pending;/);
    expect(fn).toMatch(/_pending = self\.ban_pending/);
  });

  it('the production command signs through sign_with_confirmation with the native dialog; the unconfirmed shim is test-only', () => {
    const command = body('sign_moderation').split('#[cfg(test)]')[0]!;
    expect(production).toMatch(/pub async fn sign_moderation/);
    expect(command).toMatch(/spawn_blocking/);
    expect(command).toMatch(/sign_with_confirmation\(window\.label\(\), &ownership, &request,\s*\|text\| native_confirm\(&window, text\)\)/);
    expect(command).not.toMatch(/sign_for\(/);
    expect(source).toMatch(/#\[cfg\(test\)\]\s*impl ModerationSigner \{\s*pub\(crate\) fn sign_for/);
    expect((production.match(/blocking_show_with_result\(\)/g) ?? []).length).toBe(1);
    expect((production.match(/\.dialog\(\)/g) ?? []).length).toBe(1);
  });

  it('the dialog text is built only from the validated request, with ASCII-only fields', () => {
    const fn = body('ban_confirmation_text').split('\nfn native_confirm')[0]!;
    expect(fn).toMatch(/is_ascii_alphanumeric\(\) \|\| b == b'_' \|\| b == b'-'/);
    expect(fn).toMatch(/s\.len\(\) <= 64/);
    expect((fn.match(/format!\(/g) ?? []).length).toBe(2);
    for (const [, args] of fn.matchAll(/format!\("[^"]*"((?:,[^)]*)?)\)/g)) expect(args).not.toMatch(/request\[/); // only the checked locals
  });

  it('the dialog names exactly the fields the executor sends (a change to the action table must change both)', () => {
    const shown: Record<string, string[]> = { twitch: ['targetName'], kick: ['targetName'], youtube: ['targetId', 'broadcastId'] };
    expect(production).toMatch(/if platform == "youtube" \{ "targetId" \} else \{ "targetName" \}/);
    expect(production).toMatch(/request\["broadcastId"\]\.as_str\(\)/);
    for (const [platform, rows] of Object.entries(MODERATION_ACTIONS)) {
      const row = (rows as unknown as Record<string, { targets: { field: string }[] }>).ban!;
      expect([platform, row.targets.map(t => t.field)]).toEqual([platform, shown[platform]]);
    }
  });
});

describe('items 6 and 7: the row and the shell check (green, keep)', () => {
  const dir = new URL('packages/ui/src/components/moderation/', root);
  const files = readdirSync(dir).filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f));
  it('no moderation component renders viewer text as markup', () => {
    for (const f of files) expect([f, /dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML|outerHTML/.test(readFileSync(new URL(f, dir), 'utf8'))]).toEqual([f, false]);
  });
  // The platform-link pin is a behaviour test now: ui `components/moderation/PlatformModeration.test.tsx`.
  it('isTauri is presentation only: it never gates a request, a proof or the gate', () => {
    const uses = files.filter(f => /isTauri|isModerationShell/.test(readFileSync(new URL(f, dir), 'utf8'))).sort();
    expect(uses).toEqual(['ModerationStatus.tsx', 'PlatformModeration.tsx']);
    const api = readFileSync(new URL('packages/ui/src/api/moderation.ts', root), 'utf8');
    expect(api).not.toMatch(/isTauri|isModerationShell/);
  });
});
