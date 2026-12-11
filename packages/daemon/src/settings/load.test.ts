/** The loader never launders a broken `security` block (the security layer fails closed). A block
 *  that is present but not an object reaches the reader as unreadable and closes every channel; a missing block still
 *  merges today's defaults, so a fresh install is unchanged. Proven at the layer's getter, the way the daemon reads it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSettings } from './load.js';
import { SettingsStore } from './store.js';
import { composeSecurityLayer, SECURITY_FALLBACK_MESSAGE } from '../server/securityLayer.js';
import { DEFAULT_SECURITY_LAYER_CONFIG, FAIL_CLOSED_ADDRESS, HARD_CAPS } from '../security/layer/contract.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-load-security-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const writeSettings = (body: Record<string, unknown>) =>
  writeFile(join(dir, 'settings.json'), JSON.stringify({ theme: 'dark', ...body }), 'utf8');

async function layerFromDisk() {
  const store = new SettingsStore(await loadSettings(dir));
  const warn = vi.fn();
  return { store, warn, layer: composeSecurityLayer(store, warn) };
}

function expectClosed(config: ReturnType<ReturnType<typeof composeSecurityLayer>['config']>) {
  for (const ch of ['chat', 'command', 'mic'] as const) {
    expect(config[ch]).toEqual({ address: 'streamer', maxChars: HARD_CAPS[ch], holdForReview: true });
  }
  // The alert's only address is everyone, so the hold closes it.
  expect(config.alert).toEqual({ address: FAIL_CLOSED_ADDRESS.alert, maxChars: HARD_CAPS.alert, holdForReview: true });
}

describe('a security block present but not an object fails closed at the getter', () => {
  it.each([['null', null], ['a string', 'x'], ['an array', []]])('%s', async (_name, raw) => {
    await writeSettings({ security: raw });
    const { warn, layer } = await layerFromDisk();
    expectClosed(layer.config());
    // One fallback line per channel, logged once: a second read adds nothing.
    const lines = warn.mock.calls.length;
    expect(lines).toBeGreaterThan(0);
    for (const [fields, message] of warn.mock.calls) {
      expect(message).toBe(SECURITY_FALLBACK_MESSAGE);
      expect(fields).toMatchObject({ reason: 'malformed' });
    }
    expect(new Set(warn.mock.calls.map(([f]) => (f as { channel: string }).channel))).toEqual(new Set(['chat', 'command', 'alert', 'mic']));
    expect(lines).toBe(4);
    layer.config();
    expect(warn.mock.calls.length).toBe(lines);
  });

  it('stays closed after a generic settings save re-spreads the block', async () => {
    await writeSettings({ security: null });
    const { store, layer } = await layerFromDisk();
    await store.update({ theme: 'light' });
    await store.update({ security: { chatCliSafeMode: true } } as never);
    expectClosed(layer.config());
  });

  it('keeps the CLI safe mode on for a broken block', async () => {
    await writeSettings({ security: 'x' });
    const settings = await loadSettings(dir);
    expect(settings.security.chatCliSafeMode).toBe(true);
  });
});

describe('a missing block or a whole object is unchanged', () => {
  it('a block never written reads the defaults and logs nothing', async () => {
    await writeSettings({});
    const { warn, layer } = await layerFromDisk();
    expect(layer.config()).toEqual(DEFAULT_SECURITY_LAYER_CONFIG);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a fresh install (no file) reads the defaults and logs nothing', async () => {
    const { warn, layer } = await layerFromDisk();
    expect(layer.config()).toEqual(DEFAULT_SECURITY_LAYER_CONFIG);
    expect(warn).not.toHaveBeenCalled();
  });

  it('an object block keeps its values and merges the missing keys', async () => {
    await writeSettings({ security: { chatCliSafeMode: false, chat: { address: 'subscribers', maxChars: 100, holdForReview: true } } });
    const { store, warn, layer } = await layerFromDisk();
    expect(store.get().security.chatCliSafeMode).toBe(true); // changed on purpose by brain topology S3: the helper lock reads a stored false as true
    expect(layer.config().chat).toEqual({ address: 'subscribers', maxChars: 100, holdForReview: true });
    expect(layer.config().mic).toEqual(DEFAULT_SECURITY_LAYER_CONFIG.mic);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('the three facts from disk (amendment 1): a fresh install is never read as a legacy streamer', () => {
  const facts = (s: { profile?: unknown; streamerSetUp?: boolean; streamingNow?: boolean; streamDrawIn?: string }) =>
    ({ profile: s.profile, streamerSetUp: s.streamerSetUp, streamingNow: s.streamingNow, streamDrawIn: s.streamDrawIn });
  const fromDisk = async () => {
    const store = new SettingsStore(await loadSettings(dir));
    const { onboardingNeeded } = await import('./onboarding.js');
    return { got: facts(store.get()), owed: onboardingNeeded(store.get()), store };
  };

  it('an empty data folder: a fresh install, first run owed, not set up, not streaming', async () => {
    const { got, owed } = await fromDisk();
    expect(got).toEqual({ profile: null, streamerSetUp: false, streamingNow: false, streamDrawIn: 'obs-scene' });
    expect(owed).toBe(true);
  });

  it('a settings file with other keys and no profile (older than profiles): set up, streaming as before, no first run', async () => {
    await writeSettings({ port: 3749, streamerBot: { url: 'ws://127.0.0.1:8080/' } });
    const { got, owed } = await fromDisk();
    expect(got).toEqual({ profile: 'streamer', streamerSetUp: true, streamingNow: true, streamDrawIn: 'obs-scene' });
    expect(owed).toBe(false);
  });

  it('profile: streamer with no onboarding key (an install older than profiles): opens as today, never the first run, and stays so off air', async () => {
    await writeSettings({ profile: 'streamer' });
    const { got, owed, store } = await fromDisk();
    expect(got).toEqual({ profile: 'streamer', streamerSetUp: true, streamingNow: true, streamDrawIn: 'obs-scene' });
    expect(owed).toBe(false);
    // Off air his profile reads desktop, which alone would mean "first run owed": the one test keeps him out of it.
    await store.setStreamFacts({ streamingNow: false });
    const again = await fromDisk();
    expect(again.got).toEqual({ profile: 'desktop', streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' });
    expect(again.owed).toBe(false);
  });

  it('profile: desktop: not set up, not streaming (first run owed until completed, as today)', async () => {
    await writeSettings({ profile: 'desktop' });
    const { got, owed } = await fromDisk();
    expect(got).toEqual({ profile: 'desktop', streamerSetUp: false, streamingNow: false, streamDrawIn: 'obs-scene' });
    expect(owed).toBe(true);
  });

  it('profile: null: a fresh install, first run owed, profile stays null', async () => {
    await writeSettings({ profile: null });
    const { got, owed } = await fromDisk();
    expect(got).toEqual({ profile: null, streamerSetUp: false, streamingNow: false, streamDrawIn: 'obs-scene' });
    expect(owed).toBe(true);
  });

  it('a fresh install that answered streamer and was interrupted is still fresh: not set up, not streaming', async () => {
    await writeSettings({ profile: 'streamer', onboarding: { startedAt: '2026-12-01T00:00:00.000Z' } });
    const { got, owed } = await fromDisk();
    expect(got).toEqual({ profile: 'streamer', streamerSetUp: false, streamingNow: false, streamDrawIn: 'obs-scene' });
    expect(owed).toBe(true);
  });
});
