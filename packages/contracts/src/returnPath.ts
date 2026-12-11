/**
 * THE RETURN PATH, the same on every CLI, today's and any later one. How a helper's RESULT for a job the Brain handed over reaches the Brain as a turn it speaks
 * from, with no second ask. The written contract a new helper CLI follows is `docs/brain/return-path.md`.
 *
 * The shape is the desktop shell's own report queue, proven: a durable item in a queue, delivered to the brain as its
 * own turn, the answer read from the brain CLI's transcript, and the item acked only when that turn was answered.
 *
 * 1. The Brain asks on the streamer's spoken turn (a `request`, `contracts/brain.ts`). The helper's handler answers at
 *    once: either the whole answer, or a RECEIPT (`the job is taken`). A receipt leaves the request OPEN.
 * 2. When the work is done, the helper hands its result to the bus against the open request's id
 *    (`ReturnPathDoor.result`). It is one more `answer` to that request: `replyTo` names it. One result per request;
 *    a request the Brain never made, another helper's, a closed one or one past `RESULT_OPEN_MS` is refused.
 * 3. The result waits in the Brain's inbox, keyed, and WAKES a turn of its own: the sender's seat takes its place at
 *    the turn gate (behind the streamer's sentence), the result is carried inside its sender's answer fence
 *    (`chat_answer`, `data_answer`) with the command words respelled, and the Brain's answer is spoken.
 * 4. The turn's trigger is the sender's source (`HELPER_SOURCE`), never the streamer's voice: it speaks and it starts
 *    nothing. A move, a seat row or a note in its reply is refused, whatever the result says. A chat result is viewers'
 *    words: data, like any chat line.
 * 5. Acked only when answered. A turn that could not run (the brain still loading, a failed turn, nothing speakable)
 *    leaves the result waiting: it is tried again every `RESULT_RETRY_MS`, at most `RESULT_TRIES_MAX` times, and the
 *    streamer's next spoken turn carries it in every form (never held behind a count), so it is never lost to a slim
 *    turn. A result older than `INBOX_MAX_AGE_MS` is dropped like any report, and the drop is logged.
 *
 * Relation to the board: this is the board's first wake rule ("a task wakes a
 * seat") written for the Brain alone. Design B moves the same messages onto a durable log with cursors; the message
 * shapes, the source rule and the ack-on-answered here are what that log will carry, so nothing here is a second board.
 */

/** How long a request stays open for its result after its receipt, milliseconds. */
export const RESULT_OPEN_MS = 10 * 60 * 1000;
/** How long the return path waits before it tries an unanswered result's turn again, and how many times it tries. */
export const RESULT_RETRY_MS = 15_000;
export const RESULT_TRIES_MAX = 8;
/** The most open requests the bus keeps at once; the oldest closes first. */
export const OPEN_REQUESTS_MAX = 32;
/** The key a result waits under in the Brain's inbox: one result per request. */
export const resultKey = (requestId: string): string => `result-${requestId}`;

/** The door a helper's slice is handed to send its result: as that helper only, never as another. */
export interface ReturnPathDoor {
  /** The result of the open request `replyTo`. False: refused, nothing was sent. */
  result(replyTo: string, body: string): boolean;
}

/** What became of a result turn: spoken, or it waits for the next try. */
export type ResultTurnOutcome = 'answered' | 'unanswered';

/** The words of the result turn, Nakama's own (the prompt is built in `daemon/src/avatar/brainTurns.ts`). */
export const RESULT_TURN_HEAD = "[a helper's result — from Nakama: a job you handed over earlier came back; nobody has spoken]";
