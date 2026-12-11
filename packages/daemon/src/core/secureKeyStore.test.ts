import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdir, mkdtemp, rename, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SecureKeyStore } from './secureKeyStore.js';

describe('SecureKeyStore — values kept out of settings.json, scrambled on disk', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nakama-keys-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('round-trips a key (set → get) and persists across reload', async () => {
    const s = await SecureKeyStore.load(dir);
    await s.set('elevenlabs', 'sk-secret-123');
    expect(s.get('elevenlabs')).toBe('sk-secret-123');
    const reloaded = await SecureKeyStore.load(dir); // reuses the per-install salt
    expect(reloaded.get('elevenlabs')).toBe('sk-secret-123');
  });

  it('NEVER writes the key in plaintext', async () => {
    const s = await SecureKeyStore.load(dir);
    await s.set('grok', 'xai-PLAINTEXT-KEY');
    const onDisk = await readFile(join(dir, 'secrets', 'keys.json'), 'utf8');
    expect(onDisk).not.toContain('xai-PLAINTEXT-KEY');
    expect(onDisk).toContain('grok'); // the provider name is fine; the value is scrambled
  });

  it('has() / list() expose presence + names, never values; delete removes', async () => {
    const s = await SecureKeyStore.load(dir);
    await s.set('elevenlabs', 'a');
    await s.set('grok', 'b');
    expect(s.has('elevenlabs')).toBe(true);
    expect(s.list().sort()).toEqual(['elevenlabs', 'grok']);
    await s.delete('grok');
    expect(s.has('grok')).toBe(false);
    expect(s.get('grok')).toBeNull();
  });

  it('returns null for an unknown provider', async () => {
    const s = await SecureKeyStore.load(dir);
    expect(s.get('nope')).toBeNull();
  });

  it('a value that will not decode reads as unreadable, never as set', async () => {
    const s = await SecureKeyStore.load(dir);
    await s.set('obs-websocket', 'made-up-1');
    await writeFile(join(dir, 'secrets', 'salt'), Buffer.alloc(16, 3).toString('base64'));
    const after = await SecureKeyStore.load(dir);
    expect(after.state('obs-websocket')).toBe('unreadable');
    expect(after.has('obs-websocket')).toBe(false);
    expect(after.get('obs-websocket')).toBeNull();
    expect(after.state('nope')).toBe('absent');
  });

  it('a read error on the salt (not a missing file) does not replace it; writes are refused until it reads', async () => {
    const s = await SecureKeyStore.load(dir);
    await s.set('obs-websocket', 'made-up-2');
    const salt = join(dir, 'secrets', 'salt');
    await rename(salt, `${salt}.aside`);
    await mkdir(salt); // EISDIR on read: a stand-in for EBUSY or an antivirus lock
    const blocked = await SecureKeyStore.load(dir);
    expect(blocked.writeBlock).toMatch(/salt/);
    expect(blocked.state('obs-websocket')).toBe('unreadable');
    await expect(blocked.set('obs-websocket', 'made-up-3')).rejects.toThrow(/refuses writes/);
    await expect(blocked.delete('obs-websocket')).rejects.toThrow(/refuses writes/);
    await rm(salt, { recursive: true });
    await rename(`${salt}.aside`, salt);
    expect((await SecureKeyStore.load(dir)).get('obs-websocket')).toBe('made-up-2');
  });

  it('a damaged (short) salt is not replaced either', async () => {
    const s = await SecureKeyStore.load(dir);
    await s.set('obs-websocket', 'made-up-4');
    await writeFile(join(dir, 'secrets', 'salt'), 'c2hvcnQ=');
    const blocked = await SecureKeyStore.load(dir);
    expect(blocked.writeBlock).toMatch(/damaged/);
    expect(await readFile(join(dir, 'secrets', 'salt'), 'utf8')).toBe('c2hvcnQ=');
  });

  it('only a MISSING salt is created', async () => {
    await SecureKeyStore.load(dir);
    expect((await readFile(join(dir, 'secrets', 'salt'), 'utf8')).length).toBeGreaterThan(0);
  });

  it('keys.json that cannot be read refuses writes, so a write never replaces entries it could not see', async () => {
    const s = await SecureKeyStore.load(dir);
    await s.set('obs-websocket', 'made-up-5');
    const keys = join(dir, 'secrets', 'keys.json');
    await rename(keys, `${keys}.aside`);
    await mkdir(keys);
    const blocked = await SecureKeyStore.load(dir);
    await expect(blocked.set('streamerbot-websocket', 'made-up-6')).rejects.toThrow(/refuses writes/);
    await rm(keys, { recursive: true });
    await rename(`${keys}.aside`, keys);
    expect((await SecureKeyStore.load(dir)).get('obs-websocket')).toBe('made-up-5');
  });

  it('a failed write leaves memory as it was', async () => {
    const s = await SecureKeyStore.load(dir);
    await mkdir(join(dir, 'secrets', 'keys.json.tmp')); // the atomic write's temp path is taken: the write fails
    await expect(s.set('obs-websocket', 'made-up-7')).rejects.toThrow();
    expect(s.state('obs-websocket')).toBe('absent');
  });
});
