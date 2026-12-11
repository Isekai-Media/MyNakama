/** The instructions box speaks the user's words, never a file name (rider R3 of "Nakama ships no starter persona",
 *  2026-12-07): a user on another brain would read the wrong file. The box is titled "Persona instructions"; the file
 *  on disk and the `claudeMd` config field are unchanged, so only the words the user reads are pinned here. */
import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../api/claudemd.ts', () => ({ fetchClaudeMd: () => new Promise(() => undefined), saveClaudeMd: vi.fn() }));
import { ClaudeMdEditor, PERSONA_INSTRUCTIONS_TITLE } from './ClaudeMdEditor.tsx';
import { FIXTURE_PERSONA } from '../testSupport/fixturePersona.ts';
import { PERSONA_TABS } from '../lib/personaSections.ts';

/** The source with its comments taken out: what is left is code and the words a user reads. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/\{\s*\}/g, '');
}

it('the box is titled "Persona instructions" and names no file', () => {
  expect(PERSONA_INSTRUCTIONS_TITLE).toBe('Persona instructions');
  const html = renderToStaticMarkup(<ClaudeMdEditor personaId={FIXTURE_PERSONA.id} />);
  expect(html).toContain(`>${PERSONA_INSTRUCTIONS_TITLE}<`);
  expect(html).not.toMatch(/CLAUDE\.md|AGENTS\.md/i);
});

it('the persona page, before the first save, titles the same box the same way', () => {
  const page = readFileSync(new URL('../pages/PersonaEditor.tsx', import.meta.url), 'utf8');
  expect(page).toContain(`<Group title="${PERSONA_INSTRUCTIONS_TITLE}">`);
});

it('the persona page\'s section list names the same box the same way', () => {
  const instructions = PERSONA_TABS.flatMap((tab) => [...tab.groups]).find((group) => group.id === 'instructions');
  expect(instructions?.title).toBe(PERSONA_INSTRUCTIONS_TITLE);
});

it('no word a user reads on the box, the persona page or its section list names CLAUDE.md', () => {
  for (const file of ['./ClaudeMdEditor.tsx', '../pages/PersonaEditor.tsx', '../lib/personaSections.ts']) {
    const source = withoutComments(readFileSync(new URL(file, import.meta.url), 'utf8'));
    expect(source, file).not.toMatch(/CLAUDE\.md/);
  }
});
