/**
 * The Codex provider loads on its own, before the registry, and the registry still holds every brain. An import
 * cycle (codex/installs → version → resolve → registry → codex/index) once left the registry holding `undefined`
 * here, and threw under real ESM, whenever something loaded `codex/index` first (as `brain/sceneLookSeat.ts` does).
 * The import order below is the test: codex/index first, the registry second.
 */
import { describe, expect, it } from 'vitest';
import { codexProvider } from './providers/codex/index.js';
import { BRAIN_PROVIDERS, findProvider } from './providers/registry.js';

describe('the Codex provider loaded before the registry', () => {
  it('leaves the registry holding every brain, Codex included', () => {
    expect(BRAIN_PROVIDERS.every((provider) => provider !== undefined)).toBe(true);
    expect(BRAIN_PROVIDERS.map((provider) => provider.adapter.id)).toEqual(['claude', 'codex', 'grok']);
    expect(findProvider('codex')).toBe(codexProvider);
  });
});
