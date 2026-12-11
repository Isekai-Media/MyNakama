/**
 * Codex waiting out its servers' 429 in the middle of a turn, read off its own screen (the
 * warm-up never gives up while Codex is still inside a 429 retry wait, and the 429 is
 * seen only from Codex's own output). Codex's record (rollout) holds no trace of the retry; its screen does.
 *
 * MEASURED on Codex 0.172.0 in Nakama's own terminal (NativeConversationTerminal, 120×24, the conversation launch
 * line) against a local mock provider that answered 429:
 *  - while it waits, directly above the composer, from the retry's first second until its next try:
 *      "Server is busy, reconnecting 2/5 (20s • esc to interrupt)"
 *      "  └ Exceeded retry limit, last status: 429 Too Many Requests, request id: mock-3"
 *    The "(20s" is the turn's time so far; the wait itself is never on screen. Between tries the row reads
 *    "Working (30s • esc to interrupt)" again.
 *  - when it gives up after its tries: "■ exceeded retry limit, last status: 429 Too Many Requests, request id: …"
 * Only the rows directly above the composer are read, where Codex paints its own status: the history above them
 * holds what chat said and what the model wrote, and those words must never read as Codex's.
 *
 * THE LIVE LIMIT (measured live 2026-12-02; ruled the same night): these rows were seen ONLY
 * against the mock, on the HTTP path. A real 429 on Codex 0.172.0 (the Responses WebSocket) paints NOTHING: the row
 * stays "Working (0s • esc to interrupt)" for the whole Retry-After (133 to 581 s seen), and the screen never names a
 * try. So live this reader finds nothing, and the turn ends at its reply wait with the plain no-answer-yet line
 * (refusal.ts). It is kept because it is right whenever Codex does paint the row, and costs nothing when it does not.
 * Its pins prove the reading of those rows, NOT the live 429 path.
 */

const RETRY_ROW = /^Server is busy, reconnecting (\d+)\/(\d+) \(/;
const DETAIL_ROW = /^\s+└ /;
const GAVE_UP_ROW = /^■ exceeded retry limit, last status: 429 Too Many Requests\b/;
const STATUS_429 = 'last status: 429 Too Many Requests';
/** A wrapped row's further part: indented, and not a row of its own (a detail, a prompt). */
const continues = (row: string): boolean => /^\s+\S/.test(row) && !DETAIL_ROW.test(row) && !/^\s*› /.test(row);
/** The status rows read: the retry row, its detail, and two more for a detail wrapped by a long request id. */
const STATUS_ROWS = 4;

type CodexServerWait = { attempt: number; of: number } | 'gave-up';

/** What the rows directly above Codex's composer say of a 429 retry wait: a try and its count, Codex giving up, or
 *  nothing. */
export function codexServerWait(screen: string): CodexServerWait | undefined {
  const lines = screen.split('\n');
  const composer = lines.findLastIndex((line) => /^\s*› /.test(line));
  if (composer < 1) return undefined;
  let end = composer;
  while (end > 0 && !lines[end - 1]!.trim()) end--;
  const rows = lines.slice(Math.max(0, end - STATUS_ROWS), end);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (GAVE_UP_ROW.test(row) && rows.slice(i + 1).every(continues)) return 'gave-up';
    const retry = RETRY_ROW.exec(row);
    const detail = rows[i + 1];
    if (retry && detail && DETAIL_ROW.test(detail) && detail.includes(STATUS_429) && rows.slice(i + 2).every(continues)) {
      return { attempt: Number(retry[1]), of: Number(retry[2]) };
    }
  }
  return undefined;
}
