import type { FastifyInstance } from 'fastify';
import {
  PersonaAlreadyExistsError,
  PersonaNotFoundError,
  type PersonaStore,
} from '../../personas/store.js';
import type { PersonaManager } from '../../personas/manager.js';
import type { PersonaCreatePayload, PersonaUpdatePayload } from '../../personas/types.js';
import { createExclusiveOn } from '../../personas/exclusiveOn.js';
import { readClaudeMd, USER_BLOCK_CLOSE, USER_BLOCK_OPEN } from '../../personas/claudeMd.js';
import type { PersonaConfig } from '../../personas/types.js';
import { personaReadiness } from '@nakama/contracts/personas';

/** Preserve the previous save allowance for command text, AI context and variable-length configuration lists. */
const PERSONA_BODY_LIMIT_BYTES = 1024 * 1024;

/** A start that was refused (a companion refusal) or ended in error (`persona_start_failed`) is a 409 carrying its OWN
 *  code; answered here as `{ error: <code>, message }`, because the server's generic handler would say `bad_request`. */
function startFailure(err: unknown): { error: string; message: string } | null {
  const e = err as { statusCode?: number; code?: unknown };
  if (!(err instanceof Error) || e.statusCode !== 409) return null;
  return { error: typeof e.code === 'string' && e.code ? e.code : 'start_refused', message: err.message };
}

/** The facts behind a persona's checklist (contracts `personaReadiness`), each read where it lives. */
export interface PersonaReadinessDeps {
  personasDir: string;
  /** The start gate's own words for why this persona's brain cannot start, or null. */
  brainRefusal: (persona: PersonaConfig) => Promise<string | null>;
  voiceInstalled: () => Promise<boolean>;
  streamer: () => boolean;
}

interface PersonasRouteDeps {
  store: PersonaStore;
  manager: PersonaManager;
  /** A persona went from Off to On (the warm-up and greeting start here). */
  onCameOn?: (id: string) => void;
  /** Absent: no checklist route (a test that does not need one). */
  readiness?: PersonaReadinessDeps;
}

/** The notes say something of the author's own: Nakama's user block (personas/claudeMd) is not a personality. */
export function hasPersonality(notes: string): boolean {
  let rest = notes;
  for (let at = rest.indexOf(USER_BLOCK_OPEN); at >= 0; at = rest.indexOf(USER_BLOCK_OPEN)) {
    const end = rest.indexOf(USER_BLOCK_CLOSE, at);
    rest = end < 0 ? rest.slice(0, at) : rest.slice(0, at) + rest.slice(end + USER_BLOCK_CLOSE.length);
  }
  return rest.trim().length > 0;
}

export async function personasRoutes(app: FastifyInstance, deps: PersonasRouteDeps): Promise<void> {
  const { store, manager } = deps;
  // One persona on at a time (Nakama talks D): every path that turns a persona on goes through this one rule.
  const turnOn = createExclusiveOn({ store, manager, onCameOn: deps.onCameOn });

  app.get('/api/personas', async () => {
    return await store.list();
  });

  app.get<{ Params: { id: string } }>('/api/personas/:id/brain', async req => manager.runtimeBrain(req.params.id));

  // What this persona needs to work, as a checklist (the one definition is contracts `personaReadiness`).
  if (deps.readiness) {
    const facts = deps.readiness;
    app.get<{ Params: { id: string } }>('/api/personas/:id/readiness', async (req, reply) => {
      try {
        const persona = await store.read(req.params.id);
        const [notes, brainRefusal, voiceInstalled] = await Promise.all([
          persona.claudeMdPath ? readClaudeMd(persona, facts.personasDir) : Promise.resolve({ content: '' }),
          facts.brainRefusal(persona),
          facts.voiceInstalled(),
        ]);
        return personaReadiness(persona, { personality: hasPersonality(notes.content), brainRefusal, voiceInstalled, streamer: facts.streamer() });
      } catch (err) {
        if (err instanceof PersonaNotFoundError) return reply.status(404).send({ error: 'not_found', id: req.params.id });
        throw err;
      }
    });
  }

  app.get<{ Params: { id: string } }>('/api/personas/:id', async (req, reply) => {
    try {
      return await store.read(req.params.id);
    } catch (err) {
      if (err instanceof PersonaNotFoundError) {
        return reply.status(404).send({ error: 'not_found', id: req.params.id });
      }
      throw err;
    }
  });

  app.post<{ Body: PersonaCreatePayload }>('/api/personas', { bodyLimit: PERSONA_BODY_LIMIT_BYTES }, async (req, reply) => {
    try {
      const created = await store.create(req.body);
      // Created on: the others go off first (one persona on at a time); a failed start saves it off and puts them back.
      if (created.enabled) {
        await turnOn(created.id, () => manager.applyConfigChange(created), {
          onFailed: async () => { await store.update(created.id, { enabled: false }); },
        });
      } else {
        await manager.applyConfigChange(created);
      }
      return reply.status(201).send(created);
    } catch (err) {
      if (err instanceof PersonaAlreadyExistsError) {
        return reply.status(409).send({ error: 'already_exists', id: err.id });
      }
      // A start that was refused or ended in error: said plainly, as the start and update routes say it.
      const failed = startFailure(err);
      if (failed) return reply.status(409).send(failed);
      if (err instanceof Error) {
        return reply.status(400).send({ error: 'invalid', message: err.message });
      }
      throw err;
    }
  });

  app.put<{ Params: { id: string }; Body: PersonaUpdatePayload }>(
    '/api/personas/:id',
    { bodyLimit: PERSONA_BODY_LIMIT_BYTES },
    async (req, reply) => {
      try {
        const id = req.params.id;
        const before = await store.read(id);
        const state = manager.get(id)?.state;
        const wasLive = state === 'running' || state === 'spawning';
        const save = () => manager.save(id, req.body);
        // Asked to be on: the others go off first (one persona on at a time); any other update leaves them alone. A
        // start that throws or ends in error is not left saved on (the others come back on, so one stays on).
        const { updated, needsRestart, brainRestarted, warning, held, detail } = req.body?.enabled === true
          ? await turnOn(id, save, { onFailed: async () => { if (!before.enabled || !wasLive) await store.update(id, { enabled: false }); } })
          : await save();
        reply.header('x-nakama-restart-required', String(needsRestart));
        return { persona: updated, restartRequired: needsRestart, brainRestarted, warning, held, detail };
      } catch (err) {
        if (err instanceof PersonaNotFoundError) {
          return reply.status(404).send({ error: 'not_found', id: req.params.id });
        }
        const failed = startFailure(err);
        if (failed) return reply.status(409).send(failed);
        throw err;
      }
    },
  );

  app.delete<{ Params: { id: string } }>('/api/personas/:id', async (req, reply) => {
    try {
      await manager.forget(req.params.id);
      await store.delete(req.params.id);
      return reply.status(204).send();
    } catch (err) {
      if (err instanceof PersonaNotFoundError) {
        return reply.status(404).send({ error: 'not_found', id: req.params.id });
      }
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>('/api/personas/:id/start', async (req, reply) => {
    try {
      // On: the others go off first (one persona on at a time); a refused start puts them back and is reported.
      const mod = await turnOn(req.params.id, () => manager.spawn(req.params.id));
      return { personaId: mod.id, state: mod.state, pid: mod.pid };
    } catch (err) {
      if (err instanceof PersonaNotFoundError) {
        return reply.status(404).send({ error: 'not_found', id: req.params.id });
      }
      const failed = startFailure(err);
      if (failed) return reply.status(409).send(failed);
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>('/api/personas/:id/stop', async (req, reply) => {
    const mod = manager.get(req.params.id);
    if (!mod) return reply.status(404).send({ error: 'not_running', id: req.params.id });
    await manager.save(req.params.id, { enabled: false });
    return { personaId: mod.id, state: mod.state };
  });

  app.post<{ Params: { id: string } }>('/api/personas/:id/restart', async (req, reply) => {
    try {
      const mod = await manager.restart(req.params.id);
      return { personaId: mod.id, state: mod.state, pid: mod.pid };
    } catch (err) {
      if (err instanceof PersonaNotFoundError) {
        return reply.status(404).send({ error: 'not_found', id: req.params.id });
      }
      throw err;
    }
  });
}
