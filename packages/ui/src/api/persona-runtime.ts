import { daemonHttpUrl } from '../lib/daemon.ts';

interface PersonaRuntimeReply {
  personaId: string;
  state: 'stopped' | 'spawning' | 'running' | 'error';
  pid?: number;
}

export async function startPersona(id: string): Promise<PersonaRuntimeReply> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}/start`), {
    method: 'POST',
  });
  if (!res.ok) throw await runtimeError(res, 'start');
  return (await res.json()) as PersonaRuntimeReply;
}

export async function stopPersona(id: string): Promise<PersonaRuntimeReply> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}/stop`), {
    method: 'POST',
  });
  if (!res.ok) throw new Error(`stop ${res.status}`);
  return (await res.json()) as PersonaRuntimeReply;
}

export async function restartPersona(id: string): Promise<PersonaRuntimeReply> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}/restart`), {
    method: 'POST',
  });
  if (!res.ok) throw await runtimeError(res, 'restart');
  return (await res.json()) as PersonaRuntimeReply;
}

/** The daemon's plain reason (a refused companion says why), else the verb and status. */
async function runtimeError(res: Response, verb: string): Promise<Error> {
  try {
    const body = (await res.json()) as { message?: string };
    if (body.message) return new Error(body.message);
  } catch {
    /* no JSON body */
  }
  return new Error(`${verb} ${res.status}`);
}
