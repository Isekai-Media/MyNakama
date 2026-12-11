import { daemonHttpUrl } from '../lib/daemon.ts';
import { defaultPersonaConfig, PERSONA_READINESS_PATH, type PersonaReadiness, THOUGHT_BATCH_DEFAULT, THOUGHT_BATCH_PATH, type ThoughtBatchRequest, type ThoughtBatchResponse } from '@nakama/contracts/personas';
import type { PersonaBrainRuntime } from '@nakama/contracts/cli';
import { PROTOCOL_FIELDS } from '../lib/personaHidden.ts';
export type { PersonaBrainRuntime } from '@nakama/contracts/cli';
import type {
  PersonaConfig,
  PersonaCooldowns,
  PersonaCreatePayload,
  PersonaUpdatePayload,
} from './types.ts';

export async function listPersonas(signal?: AbortSignal): Promise<PersonaConfig[]> {
  const res = await fetch(daemonHttpUrl('/api/personas'), { signal });
  if (!res.ok) throw new Error(`list personas ${res.status}`);
  return (await res.json()) as PersonaConfig[];
}

export async function getPersona(id: string, signal?: AbortSignal): Promise<PersonaConfig> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}`), { signal });
  if (!res.ok) throw new Error(`get persona ${res.status}`);
  return (await res.json()) as PersonaConfig;
}

/** The daemon refused a create because a persona with that id already exists (its 409 `already_exists`). */
export class PersonaExistsError extends Error {
  constructor(readonly id: string) {
    super(`A persona called "${id}" already exists.`);
    this.name = 'PersonaExistsError';
  }
}

export async function createPersona(payload: PersonaCreatePayload): Promise<PersonaConfig> {
  const res = await fetch(daemonHttpUrl('/api/personas'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 409) {
    const body = await Promise.resolve().then(() => res.json()).catch(() => null) as { error?: unknown; id?: unknown; message?: unknown } | null;
    if (body?.error === 'already_exists' && typeof body.id === 'string') throw new PersonaExistsError(body.id);
    throw new Error(`create failed (409): ${String(body?.message ?? body?.error ?? res.statusText)}`);
  }
  if (!res.ok) throw await problem(res, 'create');
  return (await res.json()) as PersonaConfig;
}

export interface UpdatePersonaResult {
  persona: PersonaConfig;
  restartRequired: boolean;
  brainRestarted?: boolean;
  warning?: string;
  held?: boolean;
  detail?: string;
}

/** What this persona needs to work, as the daemon judges it (contracts `personaReadiness`, the one definition). */
export async function getPersonaReadiness(id: string, signal?: AbortSignal): Promise<PersonaReadiness> {
  const res = await fetch(daemonHttpUrl(PERSONA_READINESS_PATH(id)), { signal });
  if (!res.ok) throw await problem(res, 'read checklist');
  return (await res.json()) as PersonaReadiness;
}

export async function getPersonaBrain(id: string, signal?: AbortSignal): Promise<PersonaBrainRuntime> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}/brain`), { signal });
  if (!res.ok) throw await problem(res, 'read brain');
  return res.json();
}

export async function updatePersona(
  id: string,
  patch: PersonaUpdatePayload,
): Promise<UpdatePersonaResult> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}`), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw await problem(res, 'update');
  return (await res.json()) as UpdatePersonaResult;
}

export async function deletePersona(id: string): Promise<void> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}`), {
    method: 'DELETE',
  });
  if (!res.ok && res.status !== 204) throw await problem(res, 'delete');
}

async function problem(res: Response, op: string): Promise<Error> {
  try {
    const body = (await res.json()) as { error?: string; message?: string };
    return new Error(`${op} failed (${res.status}): ${body.message ?? body.error ?? res.statusText}`);
  } catch {
    return new Error(`${op} failed (${res.status})`);
  }
}

/**
 * The New persona card's manual path: a blank persona to edit, from the daemon's own defaults so every
 * field renders, with the fields that are the user's to fill left empty (the name, and the ones the daemon derives from
 * the id: the mention triggers and the Streamer.bot action). Off until the user turns it on.
 */
export function blankPersona(cooldowns: PersonaCooldowns): PersonaConfig {
  const base = defaultPersonaConfig('', '', { cooldowns }) as PersonaConfig;
  return {
    ...base,
    filters: { ...base.filters, respondToMentions: [] },
    streamerBot: { ...base.streamerBot, replyActionName: '' },
  };
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** The daemon merges these one level deep on create (`mergePersona`), so only their changed leaves are sent. */
const PROTOCOL: ReadonlySet<string> = new Set<string>(PROTOCOL_FIELDS);
const MERGED_ONE_LEVEL = new Set(['cli', 'responseFormat', 'filters', 'cooldowns', 'limits', 'streamerBot', 'memory', 'tts', 'sprite']);

/**
 * What Save sends to `POST /api/personas` for a new persona: the trimmed name and only what the user changed from the
 * blank (a merged object's changed leaves; a list or the avatar whole). The daemon fills every untouched field from its
 * defaults with the real id, so the mention triggers and the Streamer.bot action are named after it.
 */
export function newPersonaPayload(blank: PersonaConfig, draft: PersonaConfig): PersonaCreatePayload {
  const out: Record<string, unknown> = { name: draft.name.trim() };
  for (const key of Object.keys(draft) as Array<keyof PersonaConfig>) {
    // The protocol (the reply markers) is Nakama's own: a new persona never sends it (lib/personaHidden.ts).
    if (key === 'id' || key === 'name' || PROTOCOL.has(key) || same(draft[key], blank[key])) continue;
    const value: unknown = draft[key];
    const was: unknown = blank[key];
    if (MERGED_ONE_LEVEL.has(key) && isPlainObject(value) && isPlainObject(was)) {
      const leaves: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) if (!same(v, was[k])) leaves[k] = v;
      out[key] = leaves;
    } else {
      out[key] = value;
    }
  }
  return out as PersonaCreatePayload;
}


/**
 * Idle thought cues written by the persona's own data seat (`POST /api/personas/:id/thoughts`): a batch handed back as
 * a queue for the editor; nothing is saved. A refusal (the persona is not on, the budget is spent, no answer) comes
 * back as its plain line.
 */
export async function generateThoughts(id: string, count: number = THOUGHT_BATCH_DEFAULT): Promise<string[]> {
  const res = await fetch(daemonHttpUrl(THOUGHT_BATCH_PATH(id)), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ count } satisfies ThoughtBatchRequest),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `The thoughts could not be written (${res.status}).`);
  }
  return ((await res.json()) as ThoughtBatchResponse).thoughts;
}
