/** The CLI self-check notice's home. It moved (Nakama talks B, contract §9): "CLI updated, run the self-check" lives
 *  only in the persona editor's Agent tab, in the codex seat's PersonaAgentSection. It is no longer on the Persona CLI
 *  page, Overview or Settings › Brain, and it never was on the Companions pages (2026-10-16). The first run's
 *  Brain step keeps its own self-check after a brain choice; that is the onboarding gate, not the stale notice. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const source = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const BANNER = /PersonaCanary/;

it('the Companions pages show companion things only: no self-check banner', () => {
  expect(source('./companions/CompanionStudio.tsx')).not.toMatch(BANNER);
});

it('the notice has left the Persona CLI page, Overview and Settings › Brain', () => {
  expect(source('./PersonaCli.tsx')).not.toMatch(BANNER);
  expect(source('./Overview.tsx')).not.toMatch(BANNER);
  expect(source('./settings/panels/BrainPanel.tsx')).not.toMatch(BANNER);
});
