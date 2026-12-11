/**
 * What a conversation CLI said as it died at start-up, in one plain line: so the user is told why the Brain did not
 * start, not only that it did not (2026-12-01: Codex 0.153.2 printed "error: unexpected argument '--no-daemon' found"
 * and the app showed a bare "exited during startup"). Read from the terminal's raw output, which carries the CLI's
 * stderr too (one PTY). The line is the CLI's own and goes on the persona's page, so it is cleaned to printable text
 * and capped; a CLI's usage block and hints after its error line are left out.
 */

/** The most of a CLI's words a start-up failure carries. */
export const EXIT_WORDS_MAX_CHARS = 240;

/** OSC, DCS, SOS, PM and APC strings (titles, hyperlinks), up to their terminator. */
const CONTROL_STRING = /\x1b[\]PX^_][\s\S]*?(?:\x07|\x1b\\)/g;
/** A CSI that moves to another row or clears the screen ends a line; every other CSI is dropped. */
const ROW_MOVE = /\x1b\[[\x30-\x3f]*[\x20-\x2f]*[HfEFdJ]/g;
const CSI = /\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]/g;
const LONE_ESCAPE = /\x1b./g;
const UNPRINTABLE = /[\x00-\x09\x0b-\x1f\x7f-\x9f]/g;

/** The CLI's error line if it wrote one, else its last line; undefined when it wrote nothing readable. */
export function exitWords(raw: string): string | undefined {
  const text = raw.replace(CONTROL_STRING, '').replace(ROW_MOVE, '\n').replace(CSI, '').replace(LONE_ESCAPE, '')
    .replace(/\r\n?/g, '\n').replace(UNPRINTABLE, '');
  const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const line = lines.find((l) => /^error\b/i.test(l)) ?? lines.at(-1);
  if (!line) return undefined;
  return line.length > EXIT_WORDS_MAX_CHARS ? `${line.slice(0, EXIT_WORDS_MAX_CHARS - 1)}…` : line;
}
