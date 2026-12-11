import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveDefaultPersona } from '../settings/facts.js';

export { activePersona } from '@nakama/contracts/personas';

/**
 * When each persona was created: its folder's birth time under the personas dir (a persona config carries no date of
 * its own). A folder that cannot be read has no time and sorts after those that have one (`resolveDefaultPersona`).
 */
export async function personasWithCreatedAt(
  personas: readonly { id: string }[],
  personasDir: string,
): Promise<{ id: string; createdAt?: string }[]> {
  return Promise.all(personas.map(async ({ id }) => {
    try {
      const s = await stat(join(personasDir, id));
      const ms = s.birthtimeMs > 0 ? s.birthtimeMs : s.ctimeMs;
      return { id, createdAt: new Date(ms).toISOString() };
    } catch {
      return { id };
    }
  }));
}

/**
 * THE DEFAULT PERSONA, served for the Overview's Start: the stored one while it exists, else the active one,
 * else the first created, else none (`settings/facts.ts` `resolveDefaultPersona`).
 */
export async function defaultPersonaId(deps: {
  stored: string | null | undefined;
  personas: readonly { id: string }[];
  personasDir: string;
  active?: string | null;
}): Promise<string | null> {
  return resolveDefaultPersona(deps.stored, await personasWithCreatedAt(deps.personas, deps.personasDir), deps.active);
}
