/** The security layer's settings (B1): the four channels live in the `settings.security` block beside
 *  `chatCliSafeMode`, are read ONLY through `readSecurityLayerConfig` (a hand-edited bad value falls back per key),
 *  and are written only by `setSecurity`, never by the generic patch. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { DEFAULT_SECURITY_LAYER_CONFIG, FAIL_CLOSED_ADDRESS, HARD_CAPS } from '../security/layer/contract.js';
import type { NakamaSettings } from './types.js';

let dir: string;
let base: NakamaSettings;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-security-setting-'));
  base = { ...defaultSettings(), dataDir: dir };
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const onDisk = async () => JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')) as NakamaSettings;

it('a fresh install reads today’s behaviour', () => {
  expect(new SettingsStore(base).securityLayer()).toEqual(DEFAULT_SECURITY_LAYER_CONFIG);
});

it('a hand-edited bad value fails closed for that key only (missing keys keep the defaults)', () => {
  const store = new SettingsStore({
    ...base,
    security: {
      chatCliSafeMode: true,
      chat: { address: 'subscribers', maxChars: 0, holdForReview: 'yes' },
      mic: { address: 'subscribers', maxChars: 99_999, holdForReview: true },
      alert: 'garbage',
    } as NakamaSettings['security'],
  });
  const layer = store.securityLayer();
  // A malformed hold reads true; an address the mic does not offer reads as its narrowest; a non-object channel closes.
  expect(layer.chat).toEqual({ address: 'subscribers', maxChars: HARD_CAPS.chat, holdForReview: true });
  expect(layer.mic).toEqual({ address: FAIL_CLOSED_ADDRESS.mic, maxChars: HARD_CAPS.mic, holdForReview: true });
  expect(layer.alert).toEqual({ address: FAIL_CLOSED_ADDRESS.alert, maxChars: HARD_CAPS.alert, holdForReview: true });
  expect(layer.command).toEqual(DEFAULT_SECURITY_LAYER_CONFIG.command);
});

it('setSecurity stores what the reader reads, and keeps the helper lock on', async () => {
  const store = new SettingsStore({ ...base, security: { chatCliSafeMode: false } });
  const saved = await store.setSecurity({ chat: { address: 'streamer', maxChars: 120, holdForReview: true, extra: 'x' }, rogue: { a: 1 } });
  expect(saved.chat).toEqual({ address: 'streamer', maxChars: 120, holdForReview: true });
  const disk = await onDisk();
  expect(disk.security.chatCliSafeMode).toBe(true); // changed on purpose by brain topology S3: the helper lock is always on
  expect(disk.security).toMatchObject({ chat: { address: 'streamer', maxChars: 120, holdForReview: true } });
  expect(JSON.stringify(disk.security)).not.toContain('extra');
  expect(JSON.stringify(disk.security)).not.toContain('rogue');
  expect(store.securityLayer().chat.maxChars).toBe(120);
});

it('the generic patch never writes a channel, and never turns the helper lock off (brain topology S3)', async () => {
  const store = new SettingsStore(base);
  await store.setSecurity({ mic: { address: 'streamer', maxChars: 50, holdForReview: false } });
  await store.update({ security: { chatCliSafeMode: false, mic: { address: 'everyone', maxChars: 500, holdForReview: true }, chat: { holdForReview: true } } } as never);
  expect(store.get().security.chatCliSafeMode).toBe(true);
  expect(store.securityLayer().mic).toEqual({ address: 'streamer', maxChars: 50, holdForReview: false });
  expect(store.securityLayer().chat).toEqual(DEFAULT_SECURITY_LAYER_CONFIG.chat);
  expect((await onDisk()).security).toMatchObject({ mic: { maxChars: 50 } });
});
