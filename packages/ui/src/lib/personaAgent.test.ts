import { expect, it } from 'vitest';
import { mergeSavedDraft } from './personaAgent.ts';
it('keeps edits made while save was awaiting process replacement', () => {
  const sent = { id: 'a', name: 'before', brain: { provider: 'codex', model: 'one', effort: 'low' } };
  const current = { ...sent, name: 'typed during save', brain: { ...sent.brain, model: 'two' } };
  expect(mergeSavedDraft(sent, sent, current)).toEqual(current);
  expect(mergeSavedDraft(sent, { ...sent, name: 'normalized' }, sent).name).toBe('normalized');
});
