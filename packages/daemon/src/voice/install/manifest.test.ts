import { describe, expect, it } from 'vitest';
import { NAKAMA_VOICES, VOICE_INSTALL_DOWNLOAD_BYTES } from '@nakama/contracts/voice';
import { POCKET_REVISION, PUBLISHER_HOSTS, VOICE_FILES } from './manifest.js';

describe('the fixed list', () => {
  it('names only publisher hosts over https, each file pinned to a size and a sha256, each target unique and inside the folder', () => {
    const targets = new Set<string>();
    for (const file of VOICE_FILES) {
      const url = new URL(file.url);
      expect(url.protocol).toBe('https:');
      expect(PUBLISHER_HOSTS).toContain(url.hostname);
      expect(url.search).toBe('');
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(Number.isSafeInteger(file.bytes) && file.bytes > 0).toBe(true);
      expect(file.to).toMatch(/^(downloads|pocket|nemotron)\/[\w./+-]+$/);
      expect(file.to.split('/')).not.toContain('..');
      expect(targets.has(file.to)).toBe(false); targets.add(file.to);
    }
  });
  it('pins every Hugging Face file to a commit, never a branch', () => {
    for (const file of VOICE_FILES.filter(row => new URL(row.url).hostname === 'huggingface.co')) {
      expect(file.url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
    }
  });
  it('fetches Pocket from the open no-cloning repo only, and the 19 clean voices, never cosette or jean', () => {
    const pocket = VOICE_FILES.filter(file => file.to.startsWith('pocket/'));
    for (const file of pocket) expect(file.url).toContain(`/kyutai/pocket-tts-without-voice-cloning/resolve/${POCKET_REVISION}/`);
    const voices = pocket.filter(file => file.step === 'voices').map(file => file.to.match(/embeddings\/(\w+)\.safetensors$/)![1]).sort();
    expect(voices).toEqual(NAKAMA_VOICES.map(voice => voice.id).sort());
    expect(voices).toHaveLength(19);
    expect(voices).not.toContain('cosette'); expect(voices).not.toContain('jean');
    expect(VOICE_FILES.some(file => /pocket-tts\/|tts-voices/.test(file.url))).toBe(false);
  });
  it('states the real download size', () => {
    expect(VOICE_FILES.reduce((sum, file) => sum + file.bytes, 0)).toBe(VOICE_INSTALL_DOWNLOAD_BYTES);
  });
  it('credits all 13 CC BY voices and only those', () => {
    const credited = NAKAMA_VOICES.filter(voice => voice.credit);
    expect(credited).toHaveLength(13);
    expect(credited.every(voice => voice.license === 'CC-BY-4.0')).toBe(true);
    expect(NAKAMA_VOICES.filter(voice => voice.license === 'CC-BY-4.0')).toHaveLength(13);
  });
});
