import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EntitlementStore } from './store.js';

describe('EntitlementStore — persisted tier + trial', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nakama-ent-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('first run defaults to the free tier (no file yet)', async () => {
    const store = await EntitlementStore.load(dir);
    expect(store.snapshot().tier).toBe('free');
    expect(store.entitlement().has('pro-voice')).toBe(false);
  });

  it('an activated trial persists to disk and survives a reload', async () => {
    const store = await EntitlementStore.load(dir);
    const r = await store.mutate((e) => e.activateTrial());
    expect(r.ok).toBe(true);
    // file written
    const onDisk = JSON.parse(await readFile(join(dir, 'entitlement.json'), 'utf8'));
    expect(onDisk.trial).toBeTruthy();
    // reload → trial restored, Pro in effect
    const reloaded = await EntitlementStore.load(dir);
    expect(reloaded.snapshot().trialActive).toBe(true);
    expect(reloaded.entitlement().effectiveTier()).toBe('pro');
  });

  it('a purchased tier persists', async () => {
    const store = await EntitlementStore.load(dir);
    await store.mutate((e) => e.setTier('pro'));
    const reloaded = await EntitlementStore.load(dir);
    expect(reloaded.snapshot().tier).toBe('pro');
  });
});
