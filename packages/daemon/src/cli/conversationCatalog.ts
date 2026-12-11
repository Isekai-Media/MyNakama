import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CLI_ADAPTERS } from './adapters.js';
import type { CompanionCliDetector } from './companion.js';
import type { ConversationAgentCatalog, ConversationAgentConfig, ConversationAgentModel } from './conversationAgent.js';

const modelCache = new Map<string, { stamp: string; models: ConversationAgentModel[] }>();
/** The installed-cache contract the conversation prototype reads, scoped to conversation rather than audience CLIs. */
export async function cachedConversationModels(file = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'models_cache.json')): Promise<ConversationAgentModel[]> {
  const info = await stat(file);
  const stamp = `${info.mtimeMs}:${info.ctimeMs}:${info.size}`;
  const previous = modelCache.get(file);
  if (previous?.stamp === stamp) return previous.models;
  const cache = JSON.parse(await readFile(file, 'utf8'));
  const models = (cache.models ?? []).filter((m: any) => m.visibility === 'list').map((m: any) => ({
    model: m.slug, displayName: m.display_name || m.slug, defaultReasoningEffort: m.default_reasoning_level,
    supportedReasoningEfforts: (m.supported_reasoning_levels ?? []).map((e: any) => ({ reasoningEffort: e.effort })),
  }));
  if (!models.length || models.some((m: ConversationAgentModel) => typeof m.model !== 'string' ||
    !m.supportedReasoningEfforts.length || !m.supportedReasoningEfforts.some(e => e.reasoningEffort === m.defaultReasoningEffort))) {
    throw new Error('No usable models in the installed Codex cache. Open Codex and sign in first.');
  }
  modelCache.set(file, { stamp, models });
  return models;
}

export function validateConversationConfig(input: unknown, catalog: ConversationAgentCatalog): ConversationAgentConfig {
  if (!input || typeof input !== 'object') throw Error('Choose a conversation provider, model and effort.');
  const { provider, model, effort } = input as ConversationAgentConfig;
  const adapter = catalog.providers.find(p => p.id === provider);
  if (!adapter?.available) throw Error(adapter?.unavailableReason || 'This conversation provider is unavailable.');
  if (!adapter.models.find(m => m.model === model)?.supportedReasoningEfforts.some(e => e.reasoningEffort === effort)) {
    throw Error('Choose a discovered model and one of its supported efforts.');
  }
  return { provider, model, effort };
}

export class ConversationCatalog {
  private lastGood: ConversationAgentModel[] = [];
  constructor(private detector: CompanionCliDetector, private models = cachedConversationModels) {}
  async current(): Promise<ConversationAgentCatalog> {
    const installed = await this.detector.current();
    let models: ConversationAgentModel[] = [], failure = '';
    try { models = await this.models(); this.lastGood = models; }
    catch { models = this.lastGood; failure = 'Open Codex and sign in to populate its model list, then check installed CLIs again.'; }
    const providers = CLI_ADAPTERS.map(a => {
      const status = installed.find(s => s.id === a.id);
      const offered = a.id === 'codex' ? models : a.model.options.map(m => ({ model: m.id, displayName: m.label,
        defaultReasoningEffort: 'low', supportedReasoningEfforts: (a.effort?.options ?? []).map(e => ({ reasoningEffort: e.id })) }));
      // The installed cache is discovery, never authority to add flags or efforts to exec.
      const supported = offered.filter(m => /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(m.model)).map(m => {
        const efforts = m.supportedReasoningEfforts.filter(e => a.effort?.options.some(o => o.id === e.reasoningEffort));
        return { ...m, supportedReasoningEfforts: efforts, defaultReasoningEffort:
          efforts.some(e => e.reasoningEffort === m.defaultReasoningEffort) ? m.defaultReasoningEffort : efforts[0]?.reasoningEffort ?? '' };
      }).filter(m => m.supportedReasoningEfforts.length > 0);
      const available = !!status?.launchable && !!supported.length;
      return { id: a.id, label: a.label, available, models: supported,
        ...(!available ? { unavailableReason: !status?.installed ? `${a.label} was not found.`
          : !status.launchable ? status.unavailableReason || 'This CLI cannot launch a companion yet.' : failure || 'No supported models are available.' } : {}) };
    });
    const offered = providers.find(p => p.id === 'codex')?.models ?? [];
    const model = offered.find(m => m.model === 'gpt-6-astra') ?? offered[0];
    return { providers, defaultConfig: providers.find(p => p.id === 'codex')?.available && model
      ? { provider: 'codex', model: model.model, effort: model.defaultReasoningEffort } : null };
  }
  async resolve(config?: ConversationAgentConfig): Promise<ConversationAgentConfig> {
    const catalog = await this.current();
    return validateConversationConfig(config ?? catalog.defaultConfig, catalog);
  }
}
