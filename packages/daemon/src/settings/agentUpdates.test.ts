/**
 * The spoken-beats setting: a fresh install is three beats, a patch saves one of the two words,
 * and a bad value is refused with nothing written. The door reads it live from the store.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_UPDATES_DEFAULT, readAgentUpdates } from '@nakama/contracts/plugin';
import { defaultSettings } from './defaults.js';
import { SettingsStore } from './store.js';
import type { NakamaSettings } from './types.js';

describe('agent updates', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nakama-agent-updates-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
  const store = (over: Partial<NakamaSettings> = {}) => new SettingsStore({ ...defaultSettings(), dataDir: dir, ...over } as NakamaSettings);

  it('defaults to three beats, and an absent or unknown value reads as that', () => {
    expect(defaultSettings().conversation.agentUpdates).toBe(AGENT_UPDATES_DEFAULT);
    expect(readAgentUpdates(undefined)).toBe('start, middle and end');
    expect(readAgentUpdates('end only')).toBe('end only');
    expect(readAgentUpdates('reply less')).toBe('start, middle and end');
    expect(store().get().conversation.agentUpdates).toBe('start, middle and end');
  });

  it('a patch saves end only, and anything else is refused with the previous value kept', async () => {
    const s = store();
    const next = await s.update({ conversation: { agentUpdates: 'end only' } });
    expect(next.conversation.agentUpdates).toBe('end only');
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).conversation.agentUpdates).toBe('end only');
    await expect(s.update({ conversation: { agentUpdates: 'always' as never } })).rejects.toThrow(/agentUpdates must be/);
    expect(s.get().conversation.agentUpdates).toBe('end only');
  });
});

describe('the door reads the setting from the live store', () => {
  const index = readFileSync(fileURLToPath(new URL('../index.ts', import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
  it('wires companion_state to conversation.agentUpdates', () => {
    expect(index).toContain('updates: () => readAgentUpdates(settingsStore.get().conversation.agentUpdates)');
  });
});
