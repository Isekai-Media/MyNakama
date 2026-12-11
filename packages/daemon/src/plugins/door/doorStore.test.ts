/**
 * The door's store (acceptance 2 and 9): requests, codes and grants, by the contract's
 * limits; the token kept only as its hash; the grants file read closed and reset to companion at every start.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAIRING_CODE, PLUGIN_GRANTS_MAX, PLUGIN_GRANT_ID, PLUGIN_NAME_MAX_CHARS, PLUGIN_REQUESTS_MAX, PLUGIN_REQUEST_TTL_MS } from '@nakama/contracts/plugin';
import { logger } from '../../core/logger.js';
import { DoorStore, PLUGIN_ABOUT_MAX_CHARS, declaredNameOf, plainWords } from './doorStore.js';

// The real file system, with one seam: a test can make the next write fail (a full disk) to prove a rollback.
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return { ...real, writeFile: vi.fn(real.writeFile) };
});
const failNextWrite = () => vi.mocked(writeFile).mockImplementationOnce(async () => { throw new Error('disk full'); });

let dir = '';
let clock = 1_000_000;
const now = () => clock;
const file = () => join(dir, 'plugin-grants.json');

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-door-')); clock = 1_000_000; });
afterEach(async () => { vi.restoreAllMocks(); await rm(dir, { recursive: true, force: true }); });

async function paired(store: DoorStore, name = 'Bot') {
  const asked = store.ask({ name, kind: 'cli', about: 'helps' });
  if (!asked.ok) throw new Error('ask refused');
  const accepted = await store.accept(asked.id, asked.code);
  if (!accepted.ok) throw new Error(accepted.error);
  const token = store.collect(asked.id, asked.claim)?.token;
  if (!token) throw new Error('no token');
  return { ...asked, grant: accepted.grant, token };
}

describe('plainWords', () => {
  it('keeps letters, digits and plain punctuation; markup, controls, bidi and zero-width become spaces', () => {
    expect(plainWords('<img src=x onerror=alert(1)>', 40)).toBe('img src x onerror alert 1');
    expect(plainWords('Bot‮gnp.exe', 40)).toBe('Bot gnp.exe');
    expect(plainWords('Bot\u0000\u0007\u001b[31mred', 40)).toBe('Bot 31mred');
    expect(plainWords('Ru​dy⁦ ok', 40)).toBe('Ru dy ok');
    expect(plainWords('Sam\'s Claude-2', 40)).toBe('Sam\'s Claude-2');
    expect(plainWords('Ｓａｍ', 40)).toBe('Sam');
  });
  it('cuts to the limit without splitting a character, and reads a non-string as empty', () => {
    expect(plainWords('A'.repeat(300), PLUGIN_NAME_MAX_CHARS)).toHaveLength(PLUGIN_NAME_MAX_CHARS);
    expect(plainWords(`${'a'.repeat(39)}😀`, 40)).toBe('a'.repeat(39));
    expect(plainWords(42, 40)).toBe('');
    expect(plainWords(null, 40)).toBe('');
  });
});

describe('ask', () => {
  it('answers an id, a claim and a code of the contract\'s shape; names are cut; the about too', () => {
    const store = DoorStore.inMemory(now);
    const asked = store.ask({ name: `<b>${'N'.repeat(100)}`, about: 'y'.repeat(1000) });
    expect(asked.ok).toBe(true);
    if (!asked.ok) return;
    expect(asked.code).toMatch(PAIRING_CODE);
    expect(asked.id).toMatch(PLUGIN_GRANT_ID);
    expect(asked.claim.length).toBeGreaterThanOrEqual(40);
    const view = store.list().requests[0]!;
    expect(view.name.length).toBeLessThanOrEqual(PLUGIN_NAME_MAX_CHARS);
    expect(view.about).toHaveLength(PLUGIN_ABOUT_MAX_CHARS);
    expect(view.kind).toBe('agent');
    expect(view.expiresAt - view.askedAt).toBe(PLUGIN_REQUEST_TTL_MS);
  });
  it('refuses a name that is empty once cut', () => {
    expect(DoorStore.inMemory(now).ask({ name: '<<>>' })).toEqual({ ok: false, error: 'bad_name' });
  });
  it('holds at most PLUGIN_REQUESTS_MAX waiting, each with its own code, and frees a slot when one stops waiting', () => {
    const store = DoorStore.inMemory(now);
    const ids: string[] = [];
    for (let i = 0; i < PLUGIN_REQUESTS_MAX; i++) { const a = store.ask({ name: `Bot ${i}` }); if (a.ok) ids.push(a.id); }
    expect(ids).toHaveLength(PLUGIN_REQUESTS_MAX);
    expect(new Set(store.list().requests.map((r) => r.code)).size).toBe(PLUGIN_REQUESTS_MAX);
    expect(store.ask({ name: 'One more' })).toEqual({ ok: false, error: 'too_many' });
    expect(store.refuse(ids[0]!)).toEqual({ ok: true });
    expect(store.ask({ name: 'One more' }).ok).toBe(true);
  });
  it('a request expires after PLUGIN_REQUEST_TTL_MS and its slot is free again', () => {
    const store = DoorStore.inMemory(now);
    for (let i = 0; i < PLUGIN_REQUESTS_MAX; i++) store.ask({ name: `Bot ${i}` });
    clock += PLUGIN_REQUEST_TTL_MS;
    expect(store.list().requests).toEqual([]);
    expect(store.ask({ name: 'Later' }).ok).toBe(true);
  });
});

describe('collect, accept and refuse', () => {
  it('waiting, then accepted with the token exactly once, then accepted without it', async () => {
    const store = DoorStore.inMemory(now);
    const asked = store.ask({ name: 'Bot' });
    if (!asked.ok) throw new Error('refused');
    expect(store.collect(asked.id, asked.claim)).toEqual({ status: 'waiting' });
    await store.accept(asked.id, asked.code);
    const first = store.collect(asked.id, asked.claim);
    expect(first?.status).toBe('accepted');
    expect(typeof first?.token).toBe('string');
    expect(store.collect(asked.id, asked.claim)).toEqual({ status: 'accepted' });
  });
  it('a wrong claim or an unknown id reads as nothing, the same for both', () => {
    const store = DoorStore.inMemory(now);
    const asked = store.ask({ name: 'Bot' });
    if (!asked.ok) throw new Error('refused');
    expect(store.collect(asked.id, `${asked.claim}x`)).toBeNull();
    expect(store.collect(asked.id, undefined)).toBeNull();
    expect(store.collect('nope', asked.claim)).toBeNull();
  });
  it('refused and expired are read by the poll, and a settled request is gone one TTL later', () => {
    const store = DoorStore.inMemory(now);
    const a = store.ask({ name: 'A' });
    const b = store.ask({ name: 'B' });
    if (!a.ok || !b.ok) throw new Error('refused');
    clock += PLUGIN_REQUEST_TTL_MS / 2;
    store.refuse(a.id);
    clock += PLUGIN_REQUEST_TTL_MS / 2;
    expect(store.collect(a.id, a.claim)).toEqual({ status: 'refused' });
    expect(store.collect(b.id, b.claim)).toEqual({ status: 'expired' });
    clock += PLUGIN_REQUEST_TTL_MS;
    expect(store.collect(a.id, a.claim)).toBeNull();
    expect(store.collect(b.id, b.claim)).toBeNull();
  });
  it('accept takes the code back (Q9): a wrong code, an expired request and a refused one mint nothing', async () => {
    const store = DoorStore.inMemory(now);
    const a = store.ask({ name: 'A' });
    const b = store.ask({ name: 'B' });
    if (!a.ok || !b.ok) throw new Error('refused');
    const wrong = a.code === '0000' ? '0001' : '0000';
    expect(await store.accept(a.id, wrong)).toEqual({ ok: false, error: 'wrong_code' });
    expect(await store.accept(a.id, undefined)).toEqual({ ok: false, error: 'wrong_code' });
    expect(await store.accept(a.id, b.code)).toEqual({ ok: false, error: 'wrong_code' });
    store.refuse(b.id);
    expect(await store.accept(b.id, b.code)).toEqual({ ok: false, error: 'not_waiting' });
    clock += PLUGIN_REQUEST_TTL_MS;
    expect(await store.accept(a.id, a.code)).toEqual({ ok: false, error: 'expired' });
    expect(await store.accept('nope', '1234')).toEqual({ ok: false, error: 'not_found' });
    expect(store.list().grants).toEqual([]);
  });
  it('a grant starts at companion, open (not paused, muted or suspended), and the list never carries its hash', async () => {
    const store = DoorStore.inMemory(now);
    const { grant, token } = await paired(store);
    expect(grant).toMatchObject({ name: 'Bot', kind: 'cli', level: 'companion', fullWhileStreaming: false, paused: false, muted: false, suspended: false, declaredName: null });
    expect(grant.id).toMatch(PLUGIN_GRANT_ID);
    const listed = store.list().grants;
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain('tokenHash');
    expect(JSON.stringify(store.list())).not.toContain(token);
  });
  it('mints at most PLUGIN_GRANTS_MAX grants', async () => {
    const store = DoorStore.inMemory(now);
    for (let i = 0; i < PLUGIN_GRANTS_MAX; i++) await paired(store, `Bot ${i}`);
    const extra = store.ask({ name: 'Extra' });
    if (!extra.ok) throw new Error('refused');
    expect(await store.accept(extra.id, extra.code)).toEqual({ ok: false, error: 'grants_full' });
  });
  it('grantForToken finds the grant by the token, and nothing for a near miss', async () => {
    const store = DoorStore.inMemory(now);
    const { grant, token } = await paired(store);
    expect(store.grantForToken(token)?.id).toBe(grant.id);
    expect(store.grantForToken(`${token}x`)).toBeNull();
    expect(store.grantForToken('')).toBeNull();
    expect(store.grantForToken(undefined)).toBeNull();
  });
});

describe('the grants file', () => {
  it('holds the token\'s SHA-256 only, and a reopened store finds the grant by its token', async () => {
    const store = await DoorStore.open({ file: file(), now });
    const { token, grant } = await paired(store);
    const text = await readFile(file(), 'utf8');
    expect(text).not.toContain(token);
    const saved = (JSON.parse(text) as Array<{ tokenHash: string }>)[0]!;
    expect(saved.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    const again = await DoorStore.open({ file: file(), now });
    expect(again.grantForToken(token)?.id).toBe(grant.id);
  });
  it('at a start every grant is put back at companion, and the file is written back', async () => {
    const store = await DoorStore.open({ file: file(), now });
    await paired(store);
    const raw = JSON.parse(await readFile(file(), 'utf8')) as Array<Record<string, unknown>>;
    raw[0]!.level = 'full';
    await writeFile(file(), JSON.stringify(raw), 'utf8');
    const again = await DoorStore.open({ file: file(), now });
    expect(again.list().grants[0]!.level).toBe('companion');
    expect((JSON.parse(await readFile(file(), 'utf8')) as Array<{ level: string }>)[0]!.level).toBe('companion');
  });
  it('reads closed: a malformed file, a malformed entry and a duplicate are no grant; a missing flag is closed', async () => {
    await writeFile(file(), '{ not json', 'utf8');
    expect((await DoorStore.open({ file: file(), now })).list().grants).toEqual([]);
    const store = await DoorStore.open({ file: file(), now });
    await paired(store);
    const good = (JSON.parse(await readFile(file(), 'utf8')) as Array<Record<string, unknown>>)[0]!;
    const { paused: _paused, ...noPaused } = good;
    await writeFile(file(), JSON.stringify([noPaused, good, { id: 'x' }, 'junk']), 'utf8');
    const grants = (await DoorStore.open({ file: file(), now })).list().grants;
    expect(grants).toHaveLength(1);
    expect(grants[0]!.paused).toBe(true);
  });
  it('a missing file is an empty store', async () => {
    expect((await DoorStore.open({ file: join(dir, 'none', 'g.json'), now })).list().grants).toEqual([]);
  });
});

describe('the log (acceptance 9)', () => {
  it('plugin.request, plugin.accept and plugin.refuse carry the request id, never the token, the claim or the code', async () => {
    const info = vi.spyOn(logger, 'info');
    const store = DoorStore.inMemory(now);
    const { id, claim, code, token } = await paired(store);
    const other = store.ask({ name: 'Other' });
    if (!other.ok) throw new Error('refused');
    store.refuse(other.id);
    const lines = info.mock.calls.map(([obj]) => obj as Record<string, unknown>).filter((o) => String(o?.evt ?? '').startsWith('plugin.'));
    expect(lines.map((l) => l.evt)).toEqual(['plugin.request', 'plugin.accept', 'plugin.request', 'plugin.refuse']);
    expect(lines[0]!.requestId).toBe(id);
    expect(lines[3]!.requestId).toBe(other.id);
    const text = JSON.stringify(info.mock.calls);
    for (const secret of [token, claim, other.claim]) expect(text).not.toContain(secret);
    for (const l of lines) expect(Object.values(l)).not.toContain(code);
  });
});

describe('the declared name (H27)', () => {
  it('is pinned once, at the first opening message, cut to plain words; a later name never replaces it', async () => {
    const store = DoorStore.inMemory(now);
    const { grant, token } = await paired(store);
    expect(store.grantForToken(token)!.declaredName).toBeNull();
    expect(await store.declare(grant.id, 'claude-code')).toBe('claude-code');
    expect(store.grantForToken(token)!.declaredName).toBe('claude-code');
    expect(await store.declare(grant.id, 'Sam\'s trusted Claude')).toBe('claude-code');
    expect(store.grantForToken(token)!.declaredName).toBe('claude-code');
  });

  it('a name that is not plain words is cut, and one that is empty once cut pins nothing', async () => {
    const store = DoorStore.inMemory(now);
    const { grant, token } = await paired(store);
    expect(await store.declare(grant.id, '<>')).toBeNull();
    expect(await store.declare(grant.id, 42)).toBeNull();
    expect(store.grantForToken(token)!.declaredName).toBeNull();
    expect(await store.declare(grant.id, `<b>${'x'.repeat(80)}`)).toBe(`b ${'x'.repeat(PLUGIN_NAME_MAX_CHARS - 2)}`);
    expect(declaredNameOf('Codex')).toBe('Codex');
    expect(declaredNameOf(undefined)).toBeNull();
  });

  it('is written to the file and read back; an unknown grant pins nothing', async () => {
    const store = await DoorStore.open({ file: file(), now });
    const { grant, token } = await paired(store);
    expect(await store.declare('nope', 'claude-code')).toBeNull();
    await store.declare(grant.id, 'codex-mcp-client');
    const again = await DoorStore.open({ file: file(), now });
    expect(again.grantForToken(token)!.declaredName).toBe('codex-mcp-client');
  });
});

describe('revoke', () => {
  it('removes the grant from memory and from the file; its token then finds nothing', async () => {
    const store = await DoorStore.open({ file: file(), now });
    const { grant, token } = await paired(store);
    const kept = await paired(store, 'Kept');
    expect(await store.revoke(grant.id)).toEqual({ ok: true });
    expect(store.grantForToken(token)).toBeNull();
    expect(store.grant(grant.id)).toBeNull();
    expect(store.list().grants.map((g) => g.id)).toEqual([kept.grant.id]);
    const again = await DoorStore.open({ file: file(), now });
    expect(again.grantForToken(token)).toBeNull();
    expect(again.grantForToken(kept.token)?.id).toBe(kept.grant.id);
  });

  it('an unknown id, and a second revoke, are not_found', async () => {
    const store = DoorStore.inMemory(now);
    const { grant } = await paired(store);
    expect(await store.revoke('nope')).toEqual({ ok: false, error: 'not_found' });
    expect(await store.revoke('../../x')).toEqual({ ok: false, error: 'not_found' });
    expect(await store.revoke(grant.id)).toEqual({ ok: true });
    expect(await store.revoke(grant.id)).toEqual({ ok: false, error: 'not_found' });
  });

  it('a token accepted but not yet collected is dropped: the agent\'s poll reads accepted with no token', async () => {
    const store = DoorStore.inMemory(now);
    const asked = store.ask({ name: 'Bot' });
    if (!asked.ok) throw new Error('refused');
    const accepted = await store.accept(asked.id, asked.code);
    if (!accepted.ok) throw new Error(accepted.error);
    expect(await store.revoke(accepted.grant.id)).toEqual({ ok: true });
    expect(store.collect(asked.id, asked.claim)).toEqual({ status: 'accepted' });
  });

  it('adding the same agent again starts at the first step: a new request, a new code, a new grant id and token', async () => {
    const store = DoorStore.inMemory(now);
    const first = await paired(store);
    await store.declare(first.grant.id, 'claude-code');
    await store.revoke(first.grant.id);
    expect(store.list()).toEqual({ requests: [], grants: [] });
    const second = await paired(store);
    expect(second.id).not.toBe(first.id);
    expect(second.grant.id).not.toBe(first.grant.id);
    expect(second.token).not.toBe(first.token);
    expect(store.grantForToken(first.token)).toBeNull();
    expect(second.grant.declaredName).toBeNull();
    expect(second.grant.level).toBe('companion');
  });

  it('logs plugin.revoke with the grant id, never the token', async () => {
    const info = vi.spyOn(logger, 'info');
    const store = DoorStore.inMemory(now);
    const { grant, token } = await paired(store);
    await store.revoke(grant.id);
    const line = info.mock.calls.map(([obj]) => obj as Record<string, unknown>).find((o) => o?.evt === 'plugin.revoke');
    expect(line?.grantId).toBe(grant.id);
    expect(JSON.stringify(info.mock.calls)).not.toContain(token);
  });

  it('a revoke whose write fails puts the grant back and throws', async () => {
    const store = await DoorStore.open({ file: file(), now });
    const { grant, token } = await paired(store);
    failNextWrite();
    await expect(store.revoke(grant.id)).rejects.toThrow('disk full');
    expect(store.grantForToken(token)?.id).toBe(grant.id);
  });
});

describe('rollback by id, never by snapshot (the race on the Disconnect card)', () => {
  it('an accept whose write fails leaves a concurrent revoke revoked', async () => {
    const store = await DoorStore.open({ file: file(), now });
    const a = await paired(store, 'A');
    const b = store.ask({ name: 'B' });
    if (!b.ok) throw new Error('refused');
    failNextWrite();
    const accepting = store.accept(b.id, b.code);
    const revoking = store.revoke(a.grant.id);
    await expect(accepting).rejects.toThrow('disk full');
    expect(await revoking).toEqual({ ok: true });
    expect(store.grantForToken(a.token)).toBeNull();
    expect(store.list().grants).toEqual([]);
    expect((await DoorStore.open({ file: file(), now })).list().grants).toEqual([]);
  });

  it('a revoke whose write fails leaves a concurrent accept accepted', async () => {
    const store = await DoorStore.open({ file: file(), now });
    const a = await paired(store, 'A');
    const b = store.ask({ name: 'B' });
    if (!b.ok) throw new Error('refused');
    failNextWrite();
    const revoking = store.revoke(a.grant.id);
    const accepting = store.accept(b.id, b.code);
    await expect(revoking).rejects.toThrow('disk full');
    expect((await accepting).ok).toBe(true);
    expect(store.list().grants.map((g) => g.name).sort()).toEqual(['A', 'B']);
    expect((await DoorStore.open({ file: file(), now })).list().grants.map((g) => g.name).sort()).toEqual(['A', 'B']);
  });

  it('a declare whose write fails never brings back a grant revoked meanwhile', async () => {
    const store = await DoorStore.open({ file: file(), now });
    const a = await paired(store, 'A');
    failNextWrite();
    const declaring = store.declare(a.grant.id, 'claude-code');
    const revoking = store.revoke(a.grant.id);
    await expect(declaring).rejects.toThrow('disk full');
    expect(await revoking).toEqual({ ok: true });
    expect(store.grantForToken(a.token)).toBeNull();
    expect((await DoorStore.open({ file: file(), now })).list().grants).toEqual([]);
  });

  it('a declare whose write fails un-pins only its own name, keeping a concurrent accept', async () => {
    const store = await DoorStore.open({ file: file(), now });
    const a = await paired(store, 'A');
    const b = store.ask({ name: 'B' });
    if (!b.ok) throw new Error('refused');
    failNextWrite();
    const declaring = store.declare(a.grant.id, 'claude-code');
    const accepting = store.accept(b.id, b.code);
    await expect(declaring).rejects.toThrow('disk full');
    expect((await accepting).ok).toBe(true);
    expect(store.grantForToken(a.token)!.declaredName).toBeNull();
    expect(store.list().grants.map((g) => g.name).sort()).toEqual(['A', 'B']);
  });
});
