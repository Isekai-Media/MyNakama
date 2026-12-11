/**
 * The spoken-turn token (§ D2, § D3.1, § D3.2). Minted by `ConversationService.converse` ONLY (a grep test in
 * `boundary.test.ts` holds that), with the daemon's own transcript of the streamer's mic turn. A mention, an event,
 * a bus report's turn, a reminder's turn and the greeting never mint one, so nothing a chat line, an alert or a
 * stored note causes can reach the notebook.
 *
 * The token is an empty frozen object of a module-private class, looked up by identity in a module-private Map: a
 * clone, a `{}` cast or a JSON round trip is not in the Map. It is dead after `endSpokenTurn` and 120 s after minting.
 * Its budget is one write and three reads for the whole turn.
 */

/** Minted by the daemon for ONE streamer mic turn; opaque. */
export interface SpokenTurn { readonly __spokenTurn: unique symbol }

/** How long a token lives without `endSpokenTurn`. */
const TURN_TTL_MS = 120_000;
export const WRITES_PER_TURN = 1;
export const READS_PER_TURN = 3;

class Token {}

export interface TurnState {
  readonly transcript: string;
  readonly minted: number;
  wrote: number;
  reads: number;
  /** The line about a keep that waited for a yes, settled when this turn was minted (D3.9). */
  settled: string | null;
}

const turns = new Map<object, TurnState>();

/** Minting settles a change that waits for a yes: each open notebook registers one settler, and so does the second
 *  brain for a note's held delete (`memory/secondBrain/theYes.ts`). Every settler hears the sentence; each line rides the turn. */
type Settler = (transcript: string) => string | null;
const settlers = new Set<Settler>();

export function registerSettler(settle: Settler): () => void {
  settlers.add(settle);
  return () => { settlers.delete(settle); };
}

function sweep(now: number): void {
  for (const [token, state] of turns) if (now - state.minted > TURN_TTL_MS) turns.delete(token);
}

/** In `ConversationService.converse` only, with the daemon's own transcript (STT or the Studio's typed talk). */
export function mintSpokenTurn(transcript: string): SpokenTurn {
  const now = Date.now();
  sweep(now);
  const token = Object.freeze(new Token());
  const lines: string[] = [];
  for (const settle of settlers) { const line = settle(String(transcript)); if (line) lines.push(line); }
  const settled = lines.length ? lines.join('; ') : null;
  turns.set(token, { transcript: String(transcript), minted: now, wrote: 0, reads: 0, settled });
  return token as unknown as SpokenTurn;
}

/** The live state of a token, or null for a missing, forged, ended or expired one. */
export function turnState(turn: unknown): TurnState | null {
  if (typeof turn !== 'object' || turn === null) return null;
  const state = turns.get(turn);
  if (!state) return null;
  if (Date.now() - state.minted > TURN_TTL_MS) {
    turns.delete(turn);
    return null;
  }
  return state;
}

/** The one line this turn carries about a keep that waited for a yes, or null. */
export function settledLine(turn: SpokenTurn): string | null {
  return turns.get(turn as unknown as object)?.settled ?? null;
}

/** In `converse`'s `finally`: the token is dead after this. */
export function endSpokenTurn(turn: SpokenTurn): void {
  turns.delete(turn as unknown as object);
}
