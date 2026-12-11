/**
 * What a held conversation carries over when it rolls to a fresh session:
 * the last turns VERBATIM, oldest first, up to a small fixed token budget. No summary, no extra Brain turn. The block
 * is framed as a turn brain frames its replayed history (turnPrompt.ts): under the history heading, as outside text,
 * with any heading spelled inside made inert; then the turn exactly as it was going to be sent.
 */
import { CURRENT_HEADING, HISTORY_HEADING, withInertHeadings } from '../turnPrompt.js';

/** The carry's budget: about the turn brain's own replayed history (HISTORY_LIMIT, 9,380 characters), a small part of
 *  a fresh session's first turn (K's soak: 6.6k tokens before any carry). */
export const CARRY_TOKENS = 3_000;

/** One answered turn: what the session was told, and what it answered. */
export interface CarriedTurn { readonly said: string; readonly answer: string }

/** A conservative token count: one token per three characters (code points), above what Codex's tokenizer gives for
 *  English, so a block counted under the budget is under it. */
export function estimateTokens(text: string): number {
  return Math.ceil([...text].length / 3);
}

const historyOf = (turns: readonly CarriedTurn[]): string =>
  turns.map((turn) => `User: ${turn.said}\nAssistant: ${turn.answer}`).join('\n');

/** The turn as sent with the carried turns before it; with none, the turn untouched. */
export function withCarry(prompt: string, turns: readonly CarriedTurn[]): string {
  if (!turns.length) return prompt;
  return `${HISTORY_HEADING}\n${withInertHeadings(historyOf(turns))}\n\n${CURRENT_HEADING}\n${prompt}`;
}

/** The newest whole turns whose framed block fits the budget, oldest first. A turn is never cut: the first that does
 *  not fit ends the walk. */
export function carriedTurns(turns: readonly CarriedTurn[], budget: number): CarriedTurn[] {
  let start = turns.length;
  while (start > 0 && estimateTokens(withCarry('', turns.slice(start - 1))) <= budget) start--;
  return turns.slice(start);
}

/** The answered turns a held conversation keeps for its next roll, never more than the budget can carry. */
export class CarryLog {
  private kept: CarriedTurn[] = [];
  constructor(private readonly budget = CARRY_TOKENS) {}
  /** An answered turn; one with nothing said or nothing answered is not kept. */
  push(turn: CarriedTurn): void {
    if (!turn.said.trim() || !turn.answer.trim()) return;
    this.kept = carriedTurns([...this.kept, { said: turn.said, answer: turn.answer }], this.budget);
  }
  turns(): CarriedTurn[] { return [...this.kept]; }
  clear(): void { this.kept = []; }
}
