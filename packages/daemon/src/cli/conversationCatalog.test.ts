import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cachedConversationModels, ConversationCatalog, validateConversationConfig } from './conversationCatalog.js';
import { CompanionCliDetector } from './companion.js';
const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
const models = [{ model: 'new-model', displayName: 'New', defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }, { reasoningEffort: 'ultra' }] }];
const detector = () => new CompanionCliDetector({ resolve: async c => ['codex', 'claude'].includes(c) ? `/test/${c}` : null, probe: async c => c === 'codex' ? 'codex-cli 0.164.0' : '2.1.300', loginSeen: async () => false });
it('discovers all listed models and per-model efforts without the audience registry cap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-catalog-')); dirs.push(dir);
  const file = join(dir, 'cache.json');
  await writeFile(file, JSON.stringify({ models: [
    { visibility: 'list', slug: 'new-model', display_name: 'New', default_reasoning_level: 'high', supported_reasoning_levels: [{ effort: 'high' }, { effort: 'ultra' }] },
    { visibility: 'hidden', slug: 'hidden' },
  ] }));
  expect(await cachedConversationModels(file)).toEqual(models);
});
it('intersects discovered models with exec efforts and offers installed Claude registry models', async () => {
  const service = new ConversationCatalog(detector(), async () => models);
  const catalog = await service.current();
  await expect(service.resolve({ provider: 'codex', model: 'new-model', effort: 'ultra' })).rejects.toThrow();
  expect(await service.resolve({ provider: 'codex', model: 'new-model', effort: 'high' })).toEqual({ provider: 'codex', model: 'new-model', effort: 'high' });
  expect(() => validateConversationConfig({ provider: 'codex', model: 'new-model', effort: 'invented' }, catalog)).toThrow();
  expect(validateConversationConfig({ provider: 'claude', model: 'opus', effort: 'high' }, catalog)).toEqual({ provider: 'claude', model: 'opus', effort: 'high' });
});
it('preserves discovery failures explicitly without substituting saved selections', async () => {
  const service = new ConversationCatalog(detector(), async () => { throw Error('missing cache'); });
  expect((await service.current()).providers.find(p => p.id === 'codex')?.available).toBe(false);
  await expect(service.resolve({ provider: 'codex', model: 'saved', effort: 'high' })).rejects.toThrow();
});
it('keeps exact last-good membership during a partial cache write and reuses unchanged stamps', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nakama-catalog-')); dirs.push(dir);
  const file = join(dir, 'cache.json');
  const content = { models: [{ visibility: 'list', slug: 'new-model', default_reasoning_level: 'high', supported_reasoning_levels: [{ effort: 'high' }] }] };
  await writeFile(file, JSON.stringify(content));
  const first = await cachedConversationModels(file);
  expect(await cachedConversationModels(file)).toBe(first);
  const service = new ConversationCatalog(detector(), () => cachedConversationModels(file));
  await service.current();
  await writeFile(file, '{');
  await expect(service.resolve({ provider: 'codex', model: 'new-model', effort: 'high' })).resolves.toMatchObject({ model: 'new-model' });
  await expect(service.resolve({ provider: 'codex', model: '--evil', effort: 'high' })).rejects.toThrow();
});
it.each(['--settings', '-m', 'model with spaces', 'x\n--evil'])('rejects hostile cache model %s even when discovered', async model => {
  const service = new ConversationCatalog(detector(), async () => [{ ...models[0]!, model }]);
  await expect(service.resolve({ provider: 'codex', model, effort: 'high' })).rejects.toThrow();
});
