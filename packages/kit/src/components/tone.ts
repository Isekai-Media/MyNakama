/** The kit's one vocabulary of state. Every component that shows a state maps it to a Tone, and every Tone maps
 *  to token classes here, so a state looks the same on a pill, a dot, a tile and a banner. Literal class strings
 *  only (Tailwind v4 scans them). */
export type Tone = 'idle' | 'active' | 'ok' | 'warning' | 'error' | 'info' | 'loading';

export const TONES: readonly Tone[] = ['idle', 'active', 'ok', 'warning', 'error', 'info', 'loading'];

export const TONE_DOT: Record<Tone, string> = {
  idle: 'bg-ink-muted',
  active: 'bg-accent',
  ok: 'bg-ok',
  warning: 'bg-attention',
  error: 'bg-action',
  info: 'bg-info',
  loading: 'bg-ink-muted animate-pulse',
};

export const TONE_PILL: Record<Tone, string> = {
  idle: 'bg-surface-raised text-ink-muted border-line',
  active: 'bg-accent/15 text-accent border-accent/40',
  ok: 'bg-ok/15 text-ok border-ok/40',
  warning: 'bg-attention/15 text-attention border-attention/40',
  error: 'bg-action/15 text-action border-action/40',
  info: 'bg-info/15 text-info border-info/40',
  loading: 'bg-surface-raised text-ink-muted border-line',
};

export const TONE_TEXT: Record<Tone, string> = {
  idle: 'text-ink-muted',
  active: 'text-accent',
  ok: 'text-ok',
  warning: 'text-attention',
  error: 'text-action',
  info: 'text-info',
  loading: 'text-ink-muted',
};

/** A tinted surface with a matching edge: banners, tiles, the icon well of a row. */
export const TONE_SURFACE: Record<Tone, string> = {
  idle: 'bg-surface border-line',
  active: 'bg-accent/10 border-accent/50',
  ok: 'bg-ok/10 border-ok/40',
  warning: 'bg-attention/10 border-attention/50',
  error: 'bg-action/10 border-action/50',
  info: 'bg-info/10 border-info/40',
  loading: 'bg-surface border-line',
};
