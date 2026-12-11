/**
 * The persona's voice CLI on its CLI page (talks C1): the pool's `conversation` role CLI,
 * shown read-only so the transcript visibly lands where the reply comes from.
 */
import { useEffect, useState } from 'react';
import { getAvatarState, getClis, type AvatarState, type CliInfo } from '../api/avatar.ts';
import { cliRoleOf } from '../lib/cliRoles.ts';
import type { StartQuestion } from '@nakama/contracts/cli';

export type VoiceCli =
  /** `question`: the Brain's CLI asks the user something at start (the question buttons); answered on the page. */
  | { available: true; cliId: string; state: string; pid?: number; label: string; question?: StartQuestion }
  /** The voice talks to another persona (the companion), or no conversation role exists. */
  | { available: false; companionId?: string };

export function voiceCliFor(clis: readonly CliInfo[], personaId: string): VoiceCli {
  const row = clis.find((c) => c.role === 'conversation');
  if (!row) return { available: false };
  if (row.personaId !== personaId) return { available: false, companionId: row.personaId };
  return { available: true, cliId: row.cliId, state: row.state, pid: row.pid, label: row.label, ...(row.question ? { question: row.question } : {}) };
}

/** One of the persona's other pool CLIs: today the Data Scientist's, the one helper with a pool CLI (brain topology). */
type RoleCli = Pick<CliInfo, 'cliId' | 'role' | 'label' | 'state' | 'pid'>;

/** What the persona CLI page reads from one poll of `/api/clis`: its voice CLI, its other role CLIs, and the
 *  daemon's own label for its main CLI (absent until the daemon lists that row). */
type PersonaClis = VoiceCli & { others?: readonly RoleCli[]; mainLabel?: string };

/** The voice CLI, plus the persona's other pool rows that are one of the three CLI roles (`lib/cliRoles.ts`), in the
 *  daemon's order. A row that is none of them (a retired role such as the memory analyst) gets no tab. */
export function personaClisFor(clis: readonly CliInfo[], personaId: string): PersonaClis {
  const others = clis
    .filter((c) => c.personaId === personaId && c.role !== 'main' && c.role !== 'conversation' && cliRoleOf(c.role) !== null)
    .map(({ cliId, role, label, state, pid }) => ({ cliId, role, label, state, pid }));
  const mainLabel = clis.find((c) => c.personaId === personaId && c.role === 'main')?.label;
  return { ...voiceCliFor(clis, personaId), others, ...(mainLabel ? { mainLabel } : {}) };
}

interface TerminalTarget {
  /** The `/api/pty/:id` id. */
  ptyId: string;
  reconnectKey: string;
  /** A viewer never forwards keys: the voice CLI's only input is the daemon's injection. */
  viewer: boolean;
}

/** Which CLI the page shows: the main one, the voice CLI, or another role CLI by its id (`<persona>.<role>`). */
export type CliView = 'chat' | 'voice' | (string & {});

/** The other role CLI a view names, if this persona still has it. */
function roleCliOf(view: CliView, clis: PersonaClis | null): RoleCli | undefined {
  return clis?.others?.find((c) => c.cliId === view);
}

export function terminalTarget(personaId: string, mainPid: number | undefined, view: CliView, voice: PersonaClis | null): TerminalTarget {
  if (view === 'voice' && voice?.available) {
    return { ptyId: voice.cliId, reconnectKey: `${voice.cliId}-${voice.pid ?? 'none'}-${voice.state}`, viewer: true };
  }
  // A role CLI is a viewer, like the voice CLI: its only input is the daemon's own turn.
  const role = roleCliOf(view, voice);
  if (role) return { ptyId: role.cliId, reconnectKey: `${role.cliId}-${role.pid ?? 'none'}-${role.state}`, viewer: true };
  return { ptyId: personaId, reconnectKey: `${personaId}-${mainPid ?? 'none'}`, viewer: false };
}

/** The page's one daemon-poll cadence: the voice CLI row and the renderer list. */
const POLL_MS = 2000;

/** The renderer list the daemon reports: who can play the dragon's voice. */
type RendererList = Pick<AvatarState, 'renderers'>;

/** No studio and no OBS page is connected, so a spoken reply plays nowhere. Unknown is no claim. */
export function nobodyCanHear(state: RendererList | null): boolean {
  return state !== null && state.renderers.length === 0;
}

/** Polls `/api/clis` while the persona runs; null until the first answer. */
export function useVoiceCli(personaId: string, active: boolean): PersonaClis | null {
  const [voice, setVoice] = useState<PersonaClis | null>(null);
  useEffect(() => {
    if (!active) { setVoice(null); return; }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const { clis } = await getClis(controller.signal);
        if (!controller.signal.aborted) setVoice(personaClisFor(clis, personaId));
      } catch { /* the next tick retries */ }
      if (!controller.signal.aborted) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [personaId, active]);
  return voice;
}

/** Polls `/api/avatar/state` (read-only) at the page's cadence; null until the first answer
 *  and while the daemon is unreachable. */
export function useRendererState(): RendererList | null {
  const [state, setState] = useState<RendererList | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const { renderers } = await getAvatarState(controller.signal);
        if (!controller.signal.aborted) setState({ renderers });
      } catch {
        if (!controller.signal.aborted) setState(null);
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  return state;
}
