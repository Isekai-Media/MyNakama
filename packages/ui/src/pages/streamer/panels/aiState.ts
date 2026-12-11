import type { PersonaRuntimeState } from '../../../api/events.ts';
import { panelRead } from './panelReads.ts';

export interface AiState {
  known: boolean;
  personas: ReadonlyMap<string, PersonaRuntimeState>;
  working: readonly { personaId: string; chatId: string }[];
}
export const EMPTY_AI_STATE: AiState = { known: false, personas: new Map(), working: [] };
const RUNTIME_STATES = ['stopped', 'spawning', 'running', 'error'];
export const SPEAKING_POLL_MS = 1000;

/** The mouth in words; a read that failed is unknown, never a guess. */
export function mouthLabel(speaking: boolean | null): string {
  return speaking === null ? 'unknown' : speaking ? 'Speaking' : 'Not speaking';
}

/**
 * The mouth's ground truth (`/api/avatar/speaking`) on a timer. A failed or malformed read reports null.
 * The caller aborts `signal` and calls the returned stop; after the abort nothing is reported or scheduled.
 */
export function pollSpeaking(report: (speaking: boolean | null) => void, signal: AbortSignal): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    try {
      const result = await panelRead('/api/avatar/speaking', signal) as { speaking?: unknown } | null;
      if (!signal.aborted) report(typeof result?.speaking === 'boolean' ? result.speaking : null);
    } catch { if (!signal.aborted) report(null); }
    finally { if (!signal.aborted) timer = setTimeout(() => void read(), SPEAKING_POLL_MS); }
  };
  void read();
  return () => clearTimeout(timer);
}

export function aiState(state: AiState, raw: unknown): AiState {
  if (!raw || typeof raw !== 'object') return state;
  const e = raw as Record<string, unknown>;
  if (e.type === 'hello' && Array.isArray(e.personas)) {
    let next: AiState = { known: true, personas: new Map(), working: [] };
    for (const p of e.personas) if (p && typeof p === 'object') next = aiState(next, { ...p, type: 'persona.state' });
    return next;
  }
  if (typeof e.personaId !== 'string') return state;
  if (e.type === 'persona.state' && RUNTIME_STATES.includes(e.state as string)) {
    return { ...state, personas: new Map([...state.personas, [e.personaId, e.state as PersonaRuntimeState]]),
      working: e.state === 'running' ? state.working : state.working.filter(w => w.personaId !== e.personaId) };
  }
  if (e.type === 'persona.config' && e.reason === 'deleted') {
    const personas = new Map(state.personas); personas.delete(e.personaId);
    return { ...state, personas, working: state.working.filter(w => w.personaId !== e.personaId) };
  }
  if (typeof e.chatId !== 'string') return state;
  const remaining = state.working.filter(w => w.personaId !== e.personaId || w.chatId !== e.chatId);
  if (e.type === 'reply.working') return { ...state, working: [...remaining, { personaId: e.personaId, chatId: e.chatId }] };
  if (['reply.draft', 'reply.sent', 'reply.failed', 'reply.skipped'].includes(e.type as string)) return { ...state, working: remaining };
  return state;
}
