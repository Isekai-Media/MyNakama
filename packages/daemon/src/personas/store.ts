import { readdir, readFile, mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '../core/atomicWrite.js';
import { slugify } from '../core/slugify.js';
import { logger } from '../core/logger.js';
import { defaultPersonaConfig, type PersonaDefaultDeps } from './defaults.js';
import { defaultAvatarConfig } from '../avatar/types.js';
import { READ_ALOUD_SAVED_GAPS } from '@nakama/contracts/avatar';
import { mentionsAfterRename } from '@nakama/contracts/personas';
import type {
  PersonaConfig,
  PersonaCreatePayload,
  PersonaUpdatePayload,
} from './types.js';

interface PersonaStoreDeps {
  /** Root `<dataDir>/personas/`. */
  personasDir: string;
  /** Provides defaults for new personas (settings.defaultCooldowns). */
  defaults: () => PersonaDefaultDeps;
}

export class PersonaNotFoundError extends Error {
  constructor(public id: string) {
    super(`persona not found: ${id}`);
    this.name = 'PersonaNotFoundError';
  }
}

export class PersonaAlreadyExistsError extends Error {
  constructor(public id: string) {
    super(`persona already exists: ${id}`);
    this.name = 'PersonaAlreadyExistsError';
  }
}

export class PersonaStore {
  private validateBrain?: (brain: NonNullable<PersonaConfig['brain']>) => Promise<unknown>;
  constructor(private deps: PersonaStoreDeps) {}

  setBrainValidator(validate: (brain: NonNullable<PersonaConfig['brain']>) => Promise<unknown>): void {
    this.validateBrain = validate;
  }

  /**
   * Make the personas folder if it is missing. Nakama ships no persona: nothing is ever copied
   * in, and a persona already on disk is the user's own, never touched here.
   */
  async ensureFolder(): Promise<void> {
    await mkdir(this.deps.personasDir, { recursive: true });
  }

  async list(): Promise<PersonaConfig[]> {
    const ids = await this.safeList();
    const results: PersonaConfig[] = [];
    for (const id of ids) {
      try {
        results.push(await this.read(id));
      } catch (err) {
        logger.warn({ err, id }, 'failed to read persona; skipping');
      }
    }
    results.sort((a, b) => a.name.localeCompare(b.name));
    return results;
  }

  async read(id: string): Promise<PersonaConfig> {
    const path = this.configPath(id);
    try {
      const raw = await readFile(path, 'utf-8');
      const parsed = JSON.parse(raw) as PersonaConfig;
      if (parsed.id !== id) parsed.id = id;
      // Backfill fields added after this persona was first written, so configs
      // on disk that predate them don't surface `undefined` at runtime.
      if (!Array.isArray(parsed.commands)) parsed.commands = [];
      if (parsed.streamerBot && parsed.streamerBot.prependName === undefined) {
        parsed.streamerBot.prependName = true;
      }
      // A saved file with no avatar keeps its old silence: the new-persona read-aloud default is not a saved choice.
      if (!parsed.avatar) parsed.avatar = { ...defaultAvatarConfig(), tts: { ...READ_ALOUD_SAVED_GAPS } };
      return parsed;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new PersonaNotFoundError(id);
      }
      throw err;
    }
  }

  async create(payload: PersonaCreatePayload): Promise<PersonaConfig> {
    if (!payload.name?.trim()) throw new Error('name is required');
    const id = (payload.id ?? slugify(payload.name)).trim();
    if (!id) throw new Error('id slug is empty');

    if (await this.exists(id)) throw new PersonaAlreadyExistsError(id);

    const base = defaultPersonaConfig(id, payload.name, this.deps.defaults());
    const merged = mergePersona(base, payload, id);
    if (merged.brain !== undefined) await this.validateBrain?.(merged.brain);
    await this.persist(merged);
    return merged;
  }

  async update(id: string, patch: PersonaUpdatePayload): Promise<PersonaConfig> {
    const existing = await this.read(id);
    const merged = followRename(existing, mergePersona(existing, patch, id));
    if (JSON.stringify(existing.brain) !== JSON.stringify(merged.brain) && merged.brain !== undefined) {
      await this.validateBrain?.(merged.brain);
    }
    await this.persist(merged);
    return merged;
  }

  async delete(id: string): Promise<void> {
    if (!(await this.exists(id))) throw new PersonaNotFoundError(id);
    const dir = this.personaDir(id);
    // Retry on Windows EBUSY/EPERM — the spawned CLI may still be releasing
    // its handle on the dir for a few ms after exit, even when we awaited it.
    let lastErr: unknown;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rm(dir, { recursive: true, force: true });
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'ENOTEMPTY') throw err;
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    throw lastErr;
  }

  async exists(id: string): Promise<boolean> {
    try {
      await stat(this.configPath(id));
      return true;
    } catch {
      return false;
    }
  }

  async counts(): Promise<{ total: number; enabled: number; running: number }> {
    const personas = await this.list();
    return {
      total: personas.length,
      enabled: personas.filter((p) => p.enabled).length,
      running: 0,
    };
  }

  private async safeList(): Promise<string[]> {
    try {
      const entries = await readdir(this.deps.personasDir, { withFileTypes: true });
      return entries.filter((e) => e.isDirectory()).map((e) => e.name);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
  }

  private async persist(persona: PersonaConfig): Promise<void> {
    const path = this.configPath(persona.id);
    await mkdir(this.personaDir(persona.id), { recursive: true });
    await atomicWriteFile(path, JSON.stringify(persona, null, 2));
  }

  private personaDir(id: string): string {
    return join(this.deps.personasDir, id);
  }

  private configPath(id: string): string {
    return join(this.personaDir(id), 'config.json');
  }
}

/** A rename moves the chat mentions the old name seeded (contracts `mentionsAfterRename`); a typed list stays. */
function followRename(existing: PersonaConfig, merged: PersonaConfig): PersonaConfig {
  const moved = mentionsAfterRename(existing, merged);
  return moved ? { ...merged, filters: { ...merged.filters, respondToMentions: moved } } : merged;
}

export function mergePersona(
  base: PersonaConfig,
  patch: Partial<PersonaConfig>,
  id: string,
): PersonaConfig {
  return {
    ...base,
    ...patch,
    id,
    cli: { ...base.cli, ...(patch.cli ?? {}) },
    responseFormat: { ...base.responseFormat, ...(patch.responseFormat ?? {}) },
    filters: { ...base.filters, ...(patch.filters ?? {}) },
    cooldowns: { ...base.cooldowns, ...(patch.cooldowns ?? {}) },
    limits: { ...base.limits, ...(patch.limits ?? {}) },
    streamerBot: { ...base.streamerBot, ...(patch.streamerBot ?? {}) },
    memory: { ...base.memory, ...(patch.memory ?? {}) },
    tts: { ...base.tts, ...(patch.tts ?? {}) },
    sprite: { ...base.sprite, ...(patch.sprite ?? {}) },
  };
}
