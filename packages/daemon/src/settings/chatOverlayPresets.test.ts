import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHAT_OVERLAY_PRESETS, DEFAULT_CHAT_OVERLAY, applyChatOverlayPreset, editChatOverlay, normalizeChatOverlay } from './chatOverlay.js';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { loadSettings } from './load.js';
let dir: string | undefined;
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });
describe('overlay presets', () => {
  it('starts Medium and Glass without rewriting older saved sizes', () => {
    expect(normalizeChatOverlay(undefined)).toMatchObject({ sizePreset: 'medium', lookPreset: 'glass', fontSize: 38 });
    expect(normalizeChatOverlay({ fontSize: 24 })).toMatchObject({ sizePreset: 'custom', fontSize: 24 });
  });
  it('applies each row without changing the other', () => {
    for (const preset of CHAT_OVERLAY_PRESETS) {
      const next = applyChatOverlayPreset(DEFAULT_CHAT_OVERLAY, preset.id);
      expect(next).toMatchObject(preset.values);
      expect(next[preset.group === 'size' ? 'lookPreset' : 'sizePreset']).toBe(preset.group === 'size' ? 'glass' : 'medium');
    }
  });
  it('keeps all other values when an edit switches only its row to Custom', () => {
    const big = applyChatOverlayPreset(DEFAULT_CHAT_OVERLAY, 'big');
    const edited = editChatOverlay(big, 'feather', 42);
    expect(edited).toEqual({ ...big, feather: 42, lookPreset: 'custom' });
    expect(editChatOverlay(big, 'fontSize', big.fontSize)).toEqual({ ...big, sizePreset: 'custom' });
    expect(normalizeChatOverlay(edited)).toEqual(edited);
  });
  it('persists presets and custom overrides through a daemon reload', async () => {
    dir = await mkdtemp(join(tmpdir(), 'nakama-presets-test-'));
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    const chosen = applyChatOverlayPreset(applyChatOverlayPreset(DEFAULT_CHAT_OVERLAY, 'big'), 'clear');
    await store.update({ chatOverlay: chosen });
    expect((await loadSettings(dir)).chatOverlay).toEqual(chosen);
    const custom = editChatOverlay(chosen, 'feather', 12);
    await store.update({ chatOverlay: custom });
    expect((await loadSettings(dir)).chatOverlay).toEqual(custom);
    expect((await store.update({ chatOverlay: { fontSize: 43 } })).chatOverlay).toMatchObject({ sizePreset: 'custom', lookPreset: 'custom', lines: 6, feather: 12 });
  });
});
