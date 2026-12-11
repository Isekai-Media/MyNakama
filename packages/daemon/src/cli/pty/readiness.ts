import { DEFAULT_PTY_COLS } from './viewport.js';

/** Screen markers shared by every automated persona input path. */
const CLI_SCREEN = {
  workspaceTrust: /Accessing\s*workspace:|Yes,?\s*I\s*trust\s*this\s*folder/gi,
  inputBox: /(?:^|\n)[ \t]*[─━]{3,}[ \t]*\r?\n[ \t]*[❯>]([\s\S]*?)\r?\n[ \t]*[─━]{3,}/g,
  review: /review\s+and\s+press\s+Enter\s+to\s+send/gi,
  running: /esc\s+to\s+interrupt/gi,
  clear: /\x1b\[(?:2|3)J/g,
};

export const READINESS_POLL_MS = 100;
export const CLI_RUNNING_DETAIL = 'CLI turn is still running';
export const WORKSPACE_TRUST_GUIDANCE =
  "Needs a one-time trust: open the persona's terminal in the Studio and choose 'Yes, I trust this folder'";

export type CliReadiness =
  | { state: 'ready' }
  | { state: 'starting'; reason: 'not_ready'; detail: string; output?: string }
  | { state: 'blocked'; reason: 'workspace_trust'; detail: string }
  | { state: 'blocked'; reason: 'persona_input_held'; detail: string; input?: string; review: boolean };

/** Preserve cursor-rendered word gaps and row boundaries before stripping ANSI. */
export function screenText(input: string, cols = DEFAULT_PTY_COLS): string {
  const text = input
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[\d*C/g, ' ')
    .replace(/\x1b\[[\d;]*[Hf]/g, '\n')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[()][\w]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
  // Only a rule occupying the entire row proves autowrap. Inline/padded rules
  // and shorter or longer runs must not manufacture a standalone input box.
  if (!Number.isInteger(cols) || cols <= 0) return text;
  return text.replace(/(^|\n)([─━]+)(?=[^\n─━])/g,
    (match, _row: string, rule: string) => rule.length === cols ? match + '\n' : match);
}

/**
 * `record.turnEnded`: the CLI's own record says its last turn has ended. A running footer still in
 * the stream is then history: Claude Code 2.1.322 ends a short turn by repainting a few cells, in
 * place, and never a fresh input box (live probe, 2026-11-11). Trust, review and held input stand.
 */
export function cliReadiness(output: string, cols = DEFAULT_PTY_COLS, record: { turnEnded?: boolean } = {}): CliReadiness {
  // A cleared trust dialog belongs to history, not the current input surface.
  const clears = [...output.matchAll(CLI_SCREEN.clear)];
  const lastClear = clears.at(-1);
  const text = screenText(lastClear ? output.slice(lastClear.index! + lastClear[0].length) : output, cols);
  const box = [...text.matchAll(CLI_SCREEN.inputBox)].at(-1);
  const ready = box?.index ?? -1;
  // A reflected viewer line is data. Only the footer after the final complete
  // box may identify CLI status; with no box, inspect the initial dialog.
  const status = box ? text.slice(box.index! + box[0].length) : text;
  const trust = [...status.matchAll(CLI_SCREEN.workspaceTrust)].length > 0;
  const review = [...status.matchAll(CLI_SCREEN.review)].length > 0;
  const running = !record.turnEnded && [...status.matchAll(CLI_SCREEN.running)].length > 0;
  if (trust) {
    return { state: 'blocked', reason: 'workspace_trust', detail: WORKSPACE_TRUST_GUIDANCE };
  }
  const input = box?.[1]?.trim();
  if (running) return { state: 'starting', reason: 'not_ready', detail: CLI_RUNNING_DETAIL };
  if (review || (input && !/^Try\s*"[^"\r\n]+"$/.test(input))) {
    return { ...heldInputRecovery(), input, review };
  }
  if (ready >= 0) return { state: 'ready' };
  // A partial repaint has no box to classify; keep its bytes for the submit
  // observer without promoting partial output to a ready input surface.
  return { state: 'starting', reason: 'not_ready', detail: 'Starting: waiting for the CLI ready prompt', output };
}

/**
 * Has the CLI returned to an empty input since a checkpoint? A whole fresh box proves it, and so
 * does a turn-end repaint that redraws only the empty prompt row and the bottom rule: Claude Code
 * 2.1.300 leaves the top rule on screen untouched (live self-check, 2026-10-15). The tail must sit
 * at column 0 with a full-width rule, so indented reply text cannot forge it, and nothing after it
 * may read running, review or trust.
 */
export function freshInputSettled(fresh: string, cols = DEFAULT_PTY_COLS): boolean {
  if (cliReadiness(fresh, cols).state === 'ready') return true;
  if (!Number.isInteger(cols) || cols <= 0) return false;
  const text = screenText(fresh, cols);
  const tail = [...text.matchAll(new RegExp(`(?:^|\\n)[❯>][^\\S\\n]*\\n[─━]{${cols}}(?=\\n|$)`, 'g'))].at(-1);
  if (!tail) return false;
  const status = text.slice(tail.index! + tail[0].length);
  return ![CLI_SCREEN.running, CLI_SCREEN.review, CLI_SCREEN.workspaceTrust]
    .some((marker) => new RegExp(marker.source, marker.flags.replace('g', '')).test(status));
}

/** Compact leading characters of a line's first row that identify its echo on screen (as the injector's trace). */
const INPUT_ECHO_CHARS = 24;

/** Has the CLI painted a running footer in this stretch of output? */
export function paintsRunning(output: string, cols = DEFAULT_PTY_COLS): boolean {
  return new RegExp(CLI_SCREEN.running.source, 'i').test(screenText(output, cols));
}

/**
 * Has the CLI painted anything of a line sent to it, or of a turn that line started: a running footer, its
 * paste placeholder, or an echo of its first row? `output` is what was painted since the line went in.
 * None of them after the submit wait is the screen's evidence that the line was dropped whole.
 */
export function paintsInput(output: string, text: string, cols = DEFAULT_PTY_COLS): boolean {
  if (paintsRunning(output, cols)) return true;
  const seen = screenText(output, cols);
  const compact = seen.replace(/\s+/g, '');
  const echo = text.split('\n')[0]!.replace(/\s+/g, '').slice(0, INPUT_ECHO_CHARS);
  return compact.includes('[Pastedtext#') || (echo.length > 0 && compact.includes(echo));
}

/** Last placeholder row wins; merged content cannot authorize another Enter. */
export function holdsOwnPlaceholder(output: string, pendingText: string): boolean {
  const row = screenText(output).split('\n').filter(line => line.includes('[Pasted text #')).at(-1)?.trim();
  const placeholder = row?.match(/^\[Pasted text #\d+ \+(\d+) lines\]$/);
  const newlines = pendingText.split('\n').length - 1;
  return !!placeholder && [newlines, newlines + 1].includes(Number(placeholder[1]));
}

/** Foreign/review input never authorizes a recovery key; an empty repaint reopens it. */
function heldInputRecovery(): Extract<CliReadiness, { reason: 'persona_input_held' }> {
  return { state: 'blocked', reason: 'persona_input_held', detail: 'Input is held; waiting for an empty CLI input box', review: true };
}

/** Terminal hard wrapping can split even an unbroken word in our paste. */
export function holdsOwnPaste(readiness: CliReadiness | undefined, pendingText: string): boolean {
  if (readiness?.state !== 'blocked' || readiness.reason !== 'persona_input_held') return false;
  const input = readiness.input;
  if (input?.replace(/\s+/g, '') === pendingText.replace(/\s+/g, '')) return true;
  return !!input && !input.includes('\n') && holdsOwnPlaceholder(input, pendingText);
}

/** Real PersonaModules always expose readiness; injected legacy test doubles may omit it. */
export function inputBlock(target: { state: string; readiness?: CliReadiness }, pendingText?: string): string | undefined {
  if (target.state !== 'running') return `not_ready: CLI ${target.state}`;
  const readiness = target.readiness;
  // Only this injection's exact paste may pass the second readiness check.
  // A review banner, trust dialog, or changed/merged content always withholds Enter.
  if (pendingText !== undefined && readiness?.state === 'blocked' &&
      readiness.reason === 'persona_input_held' && !readiness.review &&
      holdsOwnPaste(readiness, pendingText)) return undefined;
  return readiness && readiness.state !== 'ready'
    ? `${readiness.reason}: ${readiness.detail}`
    : undefined;
}
