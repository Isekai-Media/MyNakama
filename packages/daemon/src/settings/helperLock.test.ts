/**
 * The brain topology's settings rules (ruling 3):
 * - a helper CLI (Chat, Data Scientist) never launches with tools, on any CLI, by ANY setting: a settings file, the
 *   store's construction, or a patch that says `chatCliSafeMode: false` is read as true;
 * - the retired `agents` block (the memory analyst's switch) is dropped on read and ignored in a patch, never an error.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HELPER_ROLE_IDS } from '@nakama/contracts/agents';
import { SettingsStore } from './store.js';
import { loadSettings } from './load.js';
import { defaultSettings } from './defaults.js';
import { hardenCliArgs } from '../cli/providers/registry.js';
import { roleTransport } from '../cli/providers/roleTransport.js';
import { providerFor } from '../cli/providers/registry.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-helper-lock-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/** The reader every launcher is handed (index.ts's `chatCliSafeMode`, the canary's), as written there. */
const safeModeOf = (store: SettingsStore) => () => store.get().security?.chatCliSafeMode !== false;
const OFF = { chatCliSafeMode: false } as never;

/** A persona's args that would grant tools if they survived. */
const GRANTS = ['--dangerously-skip-permissions', '--allowedTools', 'Bash', '--tools', 'Bash', '--permission-mode', 'bypassPermissions',
  '--dangerously-bypass-approvals-and-sandbox', '--sandbox=danger-full-access'];
/** A caller's grant that survived. (Grok's own guard names `Bash` in its `--deny` list, so the tool name alone is not one.) */
const GRANTED = /dangerously|--allowedTools|bypassPermissions|danger-full-access/;

describe('the helper lock: chatCliSafeMode is always on', () => {
  it('a settings file that says false loads as true', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ security: { chatCliSafeMode: false } }));
    expect((await loadSettings(dir)).security.chatCliSafeMode).toBe(true);
  });

  it('a non-object security block still loads locked', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ security: 'off' }));
    expect((await loadSettings(dir)).security.chatCliSafeMode).toBe(true);
  });

  it('a store built from false reads true', () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, security: OFF });
    expect(store.get().security.chatCliSafeMode).toBe(true);
  });

  it('a patch that says false is ignored, never an error, and the file keeps true', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await expect(store.update({ security: OFF } as never)).resolves.toBeDefined();
    expect(store.get().security.chatCliSafeMode).toBe(true);
    const disk = JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'));
    expect(disk.security.chatCliSafeMode).toBe(true);
  });

  it('a patch never writes the layer channels either (they stay setSecurity\'s alone)', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await store.update({ security: { chat: { address: 'everyone', maxChars: 500, holdForReview: false } } } as never);
    expect(store.get().security).toEqual({ chatCliSafeMode: true });
  });

  it.each(['claude', 'codex', 'grok'])('no helper role launches %s with tools, whatever the settings say', async (command) => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ security: { chatCliSafeMode: false } }));
    const store = new SettingsStore(await loadSettings(dir));
    await store.update({ security: OFF } as never);
    const safe = safeModeOf(store)();
    expect(safe).toBe(true);
    const provider = providerFor(command)!;
    for (const role of HELPER_ROLE_IDS) {
      // A helper never rides the trusted session route, and its launch args keep no grant.
      expect(roleTransport(provider, role).kind, `${command} ${role}`).not.toBe('session');
      const { args } = hardenCliArgs(command, GRANTS, safe);
      expect(args.join(' '), `${command} ${role}`).not.toMatch(GRANTED);
    }
    const { args } = hardenCliArgs(command, GRANTS, safe);
    if (command === 'claude') { expect(args).toContain('--tools='); expect(args).not.toContain('Bash'); }
    if (command === 'grok') expect(args.join(' ')).toContain('--deny Bash');
    if (command === 'codex') expect(args[args.indexOf('--sandbox') + 1]).toBe('read-only');
  });
});

describe('the retired agents block', () => {
  it('is dropped on read, never an error', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ agents: { analystModel: true } }));
    expect(await loadSettings(dir)).not.toHaveProperty('agents');
  });

  it('is dropped when a store is built from settings that still hold it', () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir, agents: { analystModel: true } } as never);
    expect(store.get()).not.toHaveProperty('agents');
  });

  it('a patch that still carries it is ignored, never an error, and never written', async () => {
    const store = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    await expect(store.update({ agents: { analystModel: 'yes' } } as never)).resolves.toBeDefined();
    expect(store.get()).not.toHaveProperty('agents');
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'))).not.toHaveProperty('agents');
  });
});
