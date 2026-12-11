/**
 * The question buttons (the owner, 2026-12-01: "it simply highlights the button and a notification or something to
 * accept folder"): a Brain's start-up question, read from its `/api/clis` row, is a notification on every screen in
 * the question's own words, the kit card's Open CLI highlighted, and the Streamer section's new Brain CLI control
 * highlighted. None of them answers: they point at the CLI window.
 */
import { afterEach, expect, it, vi } from 'vitest';
// A server render reads a zustand store's initial state; these read the live state, as the page does once mounted.
vi.mock('../store/brainQuestions.ts', async (original) => {
  const real = await original<typeof import('../store/brainQuestions.ts')>();
  return { ...real, useBrainQuestionPoll: () => {}, useBrainQuestions: Object.assign((pick: (s: unknown) => unknown) => pick(real.useBrainQuestions.getState()), real.useBrainQuestions) };
});
vi.mock('../store/personas.ts', async (original) => {
  const real = await original<typeof import('../store/personas.ts')>();
  return { ...real, usePersonas: Object.assign((pick: (s: unknown) => unknown) => pick(real.usePersonas.getState()), real.usePersonas) };
});
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { PersonaCard } from '@nakama/kit';
import type { CliInfo } from '../api/avatar.ts';
import { brainQuestionsOf, useBrainQuestions } from '../store/brainQuestions.ts';
import { usePersonas } from '../store/personas.ts';
import { ANSWER_IN_CLI, BrainQuestionNotice, brainCliPath } from './BrainQuestionNotice.tsx';
import { BRAIN_CLI_ASKING_LABEL, BRAIN_CLI_LABEL, BrainCliButton } from '../pages/streamer/BrainCliButton.tsx';

const WORDS = 'Claude is asking whether to trust a folder: C:\\Users\\x\\.nakama\\knowledge\\memories\\notebook.';
const row = (over: Partial<CliInfo>): CliInfo => ({ personaId: 'tovar', cliId: 'tovar.conversation', role: 'conversation', label: 'Brain', state: 'spawning', bytes: 0, ...over });
const asking = () => useBrainQuestions.getState().setFrom([row({ question: { kind: 'folder', words: WORDS } })]);
afterEach(() => { useBrainQuestions.setState({ byPersona: {} }); usePersonas.setState({ byId: {}, order: [] }); });
const inRouter = (node: ReactElement) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
const unescape = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

it('RED: only a Brain row that carries a question is a question, one per persona', () => {
  expect(brainQuestionsOf([
    row({ question: { kind: 'folder', words: WORDS } }),
    row({ personaId: 'sable', cliId: 'sable.conversation' }),
    row({ personaId: 'kai', cliId: 'kai.data', role: 'data', question: { kind: 'folder', words: 'not the Brain' } }),
  ])).toEqual({ tovar: { personaId: 'tovar', cliId: 'tovar.conversation', question: { kind: 'folder', words: WORDS } } });
});

it('RED: the notification says the question in its own words and points at the CLI, and is gone with no question', () => {
  expect(inRouter(<BrainQuestionNotice />)).toBe('');
  asking();
  const html = unescape(inRouter(<BrainQuestionNotice />));
  expect(html).toContain('role="alert"');
  expect(html).toContain(WORDS);
  expect(html).toContain(ANSWER_IN_CLI);
  expect(html).toMatch(/never answers it for you/);
  expect(brainCliPath('tovar')).toBe('/personas/tovar/cli');
});

it('RED: the notification takes its look from the kit card in the attention tone, never from classes of its own', () => {
  asking();
  const html = unescape(inRouter(<BrainQuestionNotice />));
  expect(html).toMatch(/<div role="alert" data-brain-question="folder"><section data-kit="card" data-tone="attention"/);
  expect(html).toMatch(/border border-attention bg-surface shadow-raised/);
  expect(html).not.toContain('<details');
});

it('RED: the Streamer section\'s Brain CLI control is highlighted while the Brain asks, and plain otherwise', () => {
  usePersonas.setState({ byId: { tovar: { id: 'tovar', enabled: true } as never }, order: ['tovar'] });
  const plain = unescape(inRouter(<BrainCliButton />));
  expect(plain).toContain(BRAIN_CLI_LABEL);
  expect(plain).not.toContain('data-attention');
  asking();
  const lit = unescape(inRouter(<BrainCliButton />));
  expect(lit).toContain(BRAIN_CLI_ASKING_LABEL);
  expect(lit).toContain('data-attention="question"');
  expect(lit).toContain(WORDS);
});

it('RED: the kit card\'s Open CLI is highlighted with the question, and plain without one', () => {
  const props = {
    persona: { id: 'tovar', displayName: 'Tovar', cli: { command: 'claude' }, cooldowns: { perPersonaSeconds: 30 }, filters: { respondToMentions: [] } } as never,
    companion: 'dragon', state: 'spawning' as const, seats: [], voice: 'off' as const, micOn: false,
  };
  const openCli = (html: string) => unescape(html).match(/<button[^>]*>(?:(?!<\/button>).)*Open CLI<\/button>/s)?.[0] ?? '';
  expect(openCli(renderToStaticMarkup(<PersonaCard {...props} />))).not.toContain('data-attention');
  const lit = openCli(renderToStaticMarkup(<PersonaCard {...props} openCliAttention={WORDS} />));
  expect(lit).toContain('data-attention="question"');
  expect(lit).toContain(WORDS);
});
