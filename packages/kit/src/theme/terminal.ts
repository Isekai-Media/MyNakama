/**
 * The palette of a CLI drawn in a terminal (xterm) inside the app: the persona CLIs, the voice CLI. xterm takes colour
 * values, not CSS variables, so the palette lives here as values. It stays dark in every app theme: the CLIs (Claude,
 * Codex, Grok) draw their own colours for a dark terminal. Its ground, ink, cursor and status hues are the dark theme's
 * (`themes/dark.css`: --c-bg, --c-err, --c-ok, --c-warn, --c-info, --c-accent-2); a test pins them together.
 */
export const TERMINAL_THEME = {
  background: '#0b0a14', // --c-bg (dark)
  foreground: '#e4e4e7',
  cursor: '#ec4899', // --c-accent-2 (dark)
  selectionBackground: '#3f3f46',
  black: '#000000',
  red: '#f87171', // --c-err (dark)
  green: '#34d399', // --c-ok (dark)
  yellow: '#fbbf24', // --c-warn (dark)
  blue: '#60a5fa', // --c-info (dark)
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#fafafa',
  brightBlack: '#52525b',
  brightRed: '#f87171',
  brightGreen: '#34d399',
  brightYellow: '#fbbf24',
  brightBlue: '#60a5fa',
  brightMagenta: '#c084fc',
  brightCyan: '#22d3ee',
  brightWhite: '#ffffff',
} as const;
