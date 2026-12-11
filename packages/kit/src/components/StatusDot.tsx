// From ui/src/components/StatusDot.tsx@8f73630, re-tokened. The app's original is deleted; this is the only one (SPEC.md, Primitives that came from the app).
import { TONE_DOT, type Tone } from './tone.ts';

/** The daemon's three link states (the app's DaemonState) plus every kit Tone. */
export type DotState = 'connecting' | 'connected' | 'disconnected' | Tone;

const LINK: Record<'connecting' | 'connected' | 'disconnected', string> = {
  connecting: 'bg-attention animate-pulse',
  connected: 'bg-ok',
  disconnected: 'bg-action',
};

export function dotClass(state: DotState): string {
  return state === 'connecting' || state === 'connected' || state === 'disconnected' ? LINK[state] : TONE_DOT[state];
}

export function StatusDot({ state, label }: { state: DotState; label?: string }) {
  return (
    <span
      aria-label={label ?? state}
      className={`inline-block w-2.5 h-2.5 shrink-0 rounded-pill ${dotClass(state)} shadow-glow`}
    />
  );
}
