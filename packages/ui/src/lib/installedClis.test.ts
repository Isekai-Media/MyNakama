/** Only the CLIs the startup check found installed are offered (ruling 2): one not installed, one with
 *  no adapter, or one whose models could not be read is not listed at all. */
import { expect, it } from 'vitest';
import type { ConversationAgentCatalog } from '@nakama/contracts/cli';
import type { CliInstallationSnapshot } from './personaAgent.ts';
import { installedBrains, installedProviders } from './installedClis.ts';

const cli = (id: string, over: object = {}) => ({ id, label: id, command: id, installed: true, launchable: true, version: `${id} 1.0`, installs: [], loggedIn: null, models: [], efforts: [], ...over });
const installation = {
  detectedAt: 1,
  clis: [cli('codex'), cli('claude'), cli('grok', { installed: false, launchable: false, version: null }), cli('gemini', { launchable: false })],
} as unknown as CliInstallationSnapshot;
const model = (m: string) => ({ model: m, displayName: m, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] });
const catalog = {
  defaultConfig: null,
  providers: [
    { id: 'claude', label: 'Claude', available: true, models: [model('opus'), model('sonnet')] },
    { id: 'codex', label: 'Codex', available: false, unavailableReason: 'models unreadable', models: [model('gpt')] },
    { id: 'grok', label: 'Grok', available: true, models: [model('grok-4')] },
    { id: 'gemini', label: 'Gemini', available: true, models: [model('pro')] },
  ],
} as unknown as ConversationAgentCatalog;

it('lists only installed, runnable CLIs whose models were read, in detection order, starting on the first model', () => {
  expect(installedBrains(installation, catalog)).toEqual([
    { id: 'claude', label: 'Claude', version: 'claude 1.0', start: { provider: 'claude', model: 'opus', effort: 'medium' } },
  ]);
});

it('the editor’s provider list is the same installed set', () => {
  expect(installedProviders(installation, catalog).map((p) => p.id)).toEqual(['claude']);
});

it('nothing installed lists nothing', () => {
  expect(installedBrains({ clis: [], detectedAt: null }, catalog)).toEqual([]);
});
