import { beforeEach, expect, it, vi } from 'vitest';
import type { PersonaConfig } from './types.js';

/** At the start path: a refused companion never spawns, a running one is never touched,
 *  and a refused selected persona never aborts startup. The real module is faked (no PTY). */
const h = vi.hoisted(() => ({ starts: 0, restarts: 0, stops: 0 }));
vi.mock('./module.js', () => ({
  PersonaModule: class {
    state = 'stopped';
    constructor(public deps: { persona: PersonaConfig }) {}
    get id() { return this.deps.persona.id; }
    get persona() { return this.deps.persona; }
    updateConfig(persona: PersonaConfig) { this.deps.persona = persona; }
    async start() { h.starts++; this.state = 'running'; }
    async restart() { h.restarts++; this.state = 'running'; }
    stop() { h.stops++; this.state = 'stopped'; }
  },
}));
import { PersonaManager } from './manager.js';

const persona = (id: string) => ({ id, enabled: true, claudeMdPath: 'CLAUDE.md', cli: { command: 'claude', args: [], cwd: null, env: {} } }) as unknown as PersonaConfig;
let refusal: string | null;
const manager = () => new PersonaManager({
  store: { read: async (id: string) => persona(id), list: async () => [persona('a')],
    update: async (id: string, patch: Partial<PersonaConfig>) => ({ ...persona(id), ...patch }),
  } as never,
  bus: {} as never, personasDir: 'personas', sessionsDir: 'sessions',
  companionGate: async () => refusal,
});

beforeEach(() => { Object.assign(h, { starts: 0, restarts: 0, stops: 0 }); refusal = null; });

it('starts as before when the companion choice is usable', async () => {
  await manager().spawn('a');
  expect(h.starts).toBe(1);
});

it('refuses to start without a usable choice, with a 409 and the plain reason', async () => {
  refusal = 'No supported AI CLI was found on this computer.';
  await expect(manager().spawn('a')).rejects.toMatchObject({ statusCode: 409, message: refusal });
  expect(h.starts).toBe(0);
});

it('a refused restart leaves a running persona exactly as it was', async () => {
  const m = manager();
  await m.spawn('a');
  refusal = 'Codex CLI is installed, but Nakama can\'t run a companion on it yet.';
  await expect(m.restart('a')).rejects.toMatchObject({ statusCode: 409 });
  expect(h.restarts).toBe(0);
  expect(h.stops).toBe(0);
  expect(m.get('a')!.state).toBe('running');
});

it('startup never attempts to start even a previously selected unavailable persona', async () => {
  refusal = 'No supported AI CLI was found on this computer.';
  await expect(manager().syncOnStartup()).resolves.toBeUndefined();
  expect(h.starts).toBe(0);
});
