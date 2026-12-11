/** The pool tells each role CLI which role it serves, so its transport is chosen from the brain AND the role. */
import { afterEach, expect, it, vi } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';

const built = vi.hoisted(() => [] as { id: string; role?: string }[]);
vi.mock('../personas/module.js', () => ({
  PersonaModule: class {
    readonly id: string; state = 'stopped'; bytesSeen = 0;
    constructor(deps: { persona: PersonaConfig; role?: string }) { this.id = deps.persona.id; built.push({ id: this.id, role: deps.role }); }
    async start() { this.state = 'running'; }
    stop() { this.state = 'stopped'; }
    write() { /* nothing typed */ }
    onDecoderBlock() { return () => undefined; }
  },
}));
import { CliPool } from './cliPool.js';

let pool: CliPool | undefined;
afterEach(() => { pool?.stopAll(); built.length = 0; });

it('each role CLI is created knowing its own role', async () => {
  const persona = { id: 'host', cli: { command: 'codex', args: [] }, responseFormat: { openMarker: 'Reply:', closeMarker: 'End', skipMarker: 'Skip' } } as unknown as PersonaConfig;
  pool = new CliPool({ bus: new EventBus(), sessionsDir: '.', personasDir: '.', activePersona: () => persona });
  for (const role of ['conversation', 'data', 'analyst']) {
    pool.registerRole({ role, label: role, replyWaitMs: 1_000 });
    pool.warm(role);
  }
  await vi.waitFor(() => expect(pool!.list().filter((c) => c.state === 'running')).toHaveLength(3));
  expect(built).toEqual([
    { id: 'host.conversation', role: 'conversation' },
    { id: 'host.data', role: 'data' },
    { id: 'host.analyst', role: 'analyst' },
  ]);
});
