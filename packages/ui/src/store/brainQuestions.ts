import { useEffect } from 'react';
import { create } from 'zustand';
import type { StartQuestion } from '@nakama/contracts/cli';
import { getClis, type CliInfo } from '../api/avatar.ts';

/**
 * A Brain's CLI asking the user a question at start (2026-12-01: "if a user needs to accept, it simply highlights
 * the button and a notification or something to accept folder"). The daemon reports it on the Brain's row of
 * `/api/clis`; the pages point at the CLI window, and the user answers it there with the three buttons. Nakama never
 * presses the answer.
 */
interface BrainQuestion { personaId: string; cliId: string; question: StartQuestion }

/** The Brain rows (`conversation`) that carry a question now, one per persona. */
export function brainQuestionsOf(clis: readonly CliInfo[]): Record<string, BrainQuestion> {
  return Object.fromEntries(clis.filter((c) => c.role === 'conversation' && c.question)
    .map((c) => [c.personaId, { personaId: c.personaId, cliId: c.cliId, question: c.question! }]));
}

interface BrainQuestionStore {
  byPersona: Record<string, BrainQuestion>;
  setFrom: (clis: readonly CliInfo[]) => void;
}

export const useBrainQuestions = create<BrainQuestionStore>((set) => ({
  byPersona: {},
  setFrom: (clis) => set({ byPersona: brainQuestionsOf(clis) }),
}));

/** The app's one read of the Brains' questions, at the CLI page's cadence. Mounted once, by the notice. */
const BRAIN_QUESTION_POLL_MS = 2000;
export function useBrainQuestionPoll(): void {
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const { clis } = await getClis(controller.signal);
        if (!controller.signal.aborted) useBrainQuestions.getState().setFrom(clis);
      } catch { /* the next tick retries; what was known stays until then */ }
      if (!controller.signal.aborted) timer = setTimeout(() => void tick(), BRAIN_QUESTION_POLL_MS);
    };
    void tick();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
}

/** The Brain's question for one persona, or undefined. */
export function useBrainQuestion(personaId: string | undefined): BrainQuestion | undefined {
  return useBrainQuestions((s) => (personaId ? s.byPersona[personaId] : undefined));
}
