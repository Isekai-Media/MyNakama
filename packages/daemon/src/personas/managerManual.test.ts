import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PersonaConfig } from './types.js';
const h = vi.hoisted(() => ({ events: [] as string[], mainExit: undefined as Promise<void> | undefined, roleExit: undefined as Promise<void> | undefined, failStart: false }));
vi.mock('./module.js', () => ({ PersonaModule: class {
  state = 'stopped'; bytesSeen = 0; detail = 'fixture start failure';
  constructor(public deps: { persona: PersonaConfig }) {}
  get id() { return this.deps.persona.id; }
  get persona() { return this.deps.persona; }
  updateConfig(p: PersonaConfig) { this.deps.persona = p; }
  async start() { h.events.push(`start:${this.id}`); this.state = h.failStart ? 'error' : 'running'; }
  stop() { this.state = 'stopped'; }
  async stopAndWait() { h.events.push(`stop:${this.id}`); await (this.id.includes('.') ? h.roleExit : h.mainExit); this.state = 'stopped'; h.events.push(`exit:${this.id}`); }
} }));
import { PersonaManager } from './manager.js';
import { CliPool } from '../avatar/cliPool.js';
import { EventBus } from '../core/eventBus.js';
const pools: CliPool[] = [];
beforeEach(() => { h.events = []; h.mainExit = undefined; h.roleExit = undefined; h.failStart = false; });
afterEach(() => { for (const p of pools.splice(0)) p.stopAll(); });
function fixture() {
  let saved = { id: 'host', enabled: false, claudeMdPath: 'CLAUDE.md', cli: { command: 'claude', args: [], cwd: null, env: {} } } as unknown as PersonaConfig;
  const store = { read: async () => structuredClone(saved), list: async () => [structuredClone(saved)],
    update: async (_id: string, patch: Partial<PersonaConfig>) => { h.events.push(`save:${patch.enabled}`); saved = { ...saved, ...patch }; return structuredClone(saved); } };
  const manager = new PersonaManager({ store: store as never, bus: new EventBus(), personasDir: 'p', sessionsDir: 's',
    brainStatus: () => ({ held: true, detail: 'Run the self-check.' }) });
  return { manager, store };
}
it('manual On starts immediately but returns the existing self-check hold', async () => {
  const { manager, store } = fixture();
  const result = await manager.save('host', { enabled: true });
  expect(manager.get('host')?.state).toBe('running');
  expect(result).toMatchObject({ held: true, detail: 'Run the self-check.' });
  expect((await store.read()).brain).toBeUndefined();
});
it('manual Off awaits role and main exits before saving Off, with no role resurrection', async () => {
  const { manager, store } = fixture();
  const pool = new CliPool({ bus: new EventBus(), personasDir: 'p', sessionsDir: 's', activePersona: () => manager.activeForRoles() }); pools.push(pool);
  pool.registerRole({ role: 'conversation', label: 'Conversation', replyWaitMs: 100 });
  manager.setBrainParticipant(id => pool.beginBrainReplacement(id));
  await manager.save('host', { enabled: true }); pool.warm('conversation');
  await vi.waitFor(() => expect(pool.list()[0]?.state).toBe('running'));
  let roleExit!: () => void, mainExit!: () => void;
  h.roleExit = new Promise(resolve => { roleExit = resolve; }); h.mainExit = new Promise(resolve => { mainExit = resolve; });
  h.events = [];
  let done = false; const pending = manager.save('host', { enabled: false }).then(() => { done = true; });
  await vi.waitFor(() => expect(h.events).toContain('stop:host.conversation'));
  expect(done).toBe(false); expect((await store.read()).enabled).toBe(true);
  roleExit(); await vi.waitFor(() => expect(h.events).toContain('stop:host'));
  expect(done).toBe(false); expect((await store.read()).enabled).toBe(true);
  mainExit(); await pending;
  expect((await store.read()).enabled).toBe(false);
  expect(manager.activeForRoles()).toBeUndefined();
  pool.warm('conversation'); expect((await pool.submit('conversation', 'do not launch')).ok).toBe(false);
  expect(pool.list()[0]?.state).toBe('stopped');
  expect(h.events.indexOf('save:false')).toBeGreaterThan(h.events.indexOf('exit:host'));
});
it('failed main stop stays visibly On and rejects instead of persisting success', async () => {
  const { manager, store } = fixture(); await manager.save('host', { enabled: true });
  vi.spyOn(manager.get('host')!, 'stopAndWait').mockRejectedValue(Error('exit timeout'));
  await expect(manager.save('host', { enabled: false })).rejects.toThrow('exit timeout');
  expect((await store.read()).enabled).toBe(true);
});
it('a failed role exit refuses Off without stopping the main or saving Off', async () => {
  const { manager, store } = fixture(); await manager.save('host', { enabled: true });
  manager.setBrainParticipant(async () => { throw Error('role exit timeout'); });
  await expect(manager.save('host', { enabled: false })).rejects.toThrow('role exit timeout');
  expect(manager.get('host')?.state).toBe('running');
  expect((await store.read()).enabled).toBe(true);
});
it('explicit Off stops a live-only persona even if its saved flag was already false', async () => {
  const { manager } = fixture(); await manager.spawn('host');
  await manager.save('host', { enabled: false });
  expect(manager.get('host')?.state).toBe('stopped');
});
it('a stopped retained module cannot be selected to launch background roles', async () => {
  const { manager } = fixture(); await manager.spawn('host');
  await manager.get('host')!.stopAndWait();
  expect(manager.activeForRoles()).toBeUndefined();
});
