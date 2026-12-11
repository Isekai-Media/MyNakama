import { beforeEach, expect, it, vi } from 'vitest';
import type { PersonaConfig } from './types.js';
const h = vi.hoisted(() => ({ order: [] as string[], fail: false, close: undefined as undefined | (() => Promise<void>) }));
vi.mock('./module.js', () => ({ PersonaModule: class {
  state = 'stopped'; detail = 'start failed';
  constructor(public deps: { persona: PersonaConfig }) {}
  get persona() { return this.deps.persona; }
  updateConfig(p: PersonaConfig) { this.deps.persona = p; }
  async start() { h.order.push(`start:${this.persona.cli.command}`); this.state = h.fail ? 'error' : 'running'; }
  async stopAndWait() { h.order.push('stop'); this.state = 'stopped'; await h.close?.(); }
  stop() { this.state = 'stopped'; }
} }));
vi.mock('../core/logger.js', () => { const log = { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), child: () => log }; return { logger: log }; });
import { PersonaManager } from './manager.js';
const brain = { provider: 'codex' as const, model: 'gpt-6-astra', effort: 'low' };
function setup(settingsBrain = { cli: 'claude' as 'claude' | 'codex', model: 'haiku', effort: 'high' }, extra = {}) {
  let p = { id: 'host', enabled: true, claudeMdPath: 'CLAUDE.md', cli: { command: 'claude', args: [], cwd: null, env: {} } } as unknown as PersonaConfig;
  const store = { read: async () => structuredClone(p), update: async (_id: string, patch: Partial<PersonaConfig>) => {
    h.order.push('persist'); p = { ...p, ...patch }; return structuredClone(p);
  } };
  const validateBrain = vi.fn(async (b) => { if (b.model.startsWith('-')) throw Error('invalid model'); });
  const m = new PersonaManager({ store: store as never, bus: {} as never, personasDir: 'p', sessionsDir: 's',
    companionCli: () => settingsBrain, validateBrain, ...extra });
  const release = vi.fn();
  m.setBrainParticipant(async () => { h.order.push('roles-stop'); return { restart: async () => { h.order.push('roles-start'); }, release }; });
  return { m, store, validateBrain, release };
}
beforeEach(() => { h.order = []; h.fail = false; h.close = undefined; });
it('waits for all exits, saves and replaces main and roles with persona precedence', async () => {
  const { m, release } = setup(); await m.spawn('host'); h.order = [];
  await m.save('host', { brain });
  expect(h.order).toEqual(['roles-stop', 'stop', 'persist', 'start:codex', 'roles-start']);
  expect(m.get('host')!.persona.cli.args).toEqual(['-m', brain.model, '-c', 'model_reasoning_effort=low']);
  expect(release).toHaveBeenCalledOnce();
  h.order = []; await m.save('host', { brain }); expect(h.order).toEqual(['persist']);
});
it('keeps a stopped persona stopped and refuses hostile values before persistence', async () => {
  const { m, store } = setup();
  await expect(m.save('host', { brain: { ...brain, model: '--settings' } })).rejects.toThrow();
  expect(h.order).toEqual([]);
  await m.save('host', { brain });
  expect(h.order).toEqual(['roles-stop', 'persist', 'roles-start']);
  expect(m.get('host')).toBeNull(); expect((await store.read()).brain).toEqual(brain);
});
it('reports failed restart and releases the role barrier', async () => {
  const { m, release } = setup(); await m.spawn('host'); h.fail = true;
  await expect(m.save('host', { brain })).rejects.toThrow('start failed');
  expect(release).toHaveBeenCalledOnce();
});

it('recovers the old live brain when its first exit wait times out', async () => {
  const { m, store } = setup(); await m.spawn('host');
  h.close = vi.fn().mockRejectedValueOnce(Error('exit timeout')).mockResolvedValue(undefined);
  await expect(m.save('host', { brain })).rejects.toThrow('kept your old brain, running');
  expect(m.get('host')!.state).toBe('running');
  expect(m.get('host')!.persona.cli.command).toBe('claude');
  expect((await store.read()).brain).toBeUndefined();
});
it('restores saved brain and CLI when the new brain cannot start', async () => {
  const { m, store } = setup(); await m.spawn('host');
  const mod = m.get('host')!;
  vi.spyOn(mod, 'start').mockImplementationOnce(async () => { (mod as any).state = 'error'; });
  await expect(m.save('host', { brain })).rejects.toThrow('kept your old brain, running');
  expect(mod.state).toBe('running'); expect(mod.persona.cli.command).toBe('claude');
  expect((await store.read()).brain).toBeUndefined();
});
it('reports when neither brain can restart', async () => {
  const { m } = setup(); await m.spawn('host'); h.fail = true;
  await expect(m.save('host', { brain })).rejects.toThrow('could not restart either');
});
it('keeps a failed deletion recoverable and restores its live module', async () => {
  const { m } = setup(); await m.spawn('host');
  h.close = vi.fn().mockRejectedValueOnce(Error('exit timeout')).mockResolvedValue(undefined);
  await expect(m.forget('host')).rejects.toThrow('exit timeout');
  expect(m.get('host')?.state).toBe('running');
});
it('keeps a successful main save and names a failed role', async () => {
  const { m, store } = setup(); await m.spawn('host');
  m.setBrainParticipant(async () => ({ release: vi.fn(), restart: async () => { throw Error('role analyst did not start'); } }));
  const result = await m.save('host', { brain });
  expect(result.warning).toContain('saved; role analyst did not start');
  expect(m.get('host')!.state).toBe('running'); expect((await store.read()).brain).toEqual(brain);
});
it('starts a persona enabled in the same brain-changing save', async () => {
  const { m, store } = setup(); await store.update('host', { enabled: false });
  await m.save('host', { brain, enabled: true });
  expect(m.get('host')?.state).toBe('running');
});
it('restarts a manually running persona even when its startup-enabled flag is off', async () => {
  const { m, store } = setup(); await store.update('host', { enabled: false }); await m.spawn('host');
  await m.save('host', { brain });
  expect(m.get('host')?.state).toBe('running');
  expect(m.get('host')?.persona.cli.command).toBe('codex');
});
it('honors an explicit disable combined with a brain edit', async () => {
  const { m } = setup(); await m.spawn('host');
  const result = await m.save('host', { brain, enabled: false });
  expect(m.get('host')?.state).toBe('stopped'); expect(result.brainRestarted).toBe(false);
});
it('starts a held self-check without awaiting it and returns the pause detail', async () => {
  const check = vi.fn(() => new Promise(() => {}));
  const status = { held: true, detail: 'Check pending' };
  const { m } = setup(undefined, { brainStatus: () => status, checkBrain: check }); await m.spawn('host');
  const result = await m.save('host', { brain });
  expect(check).toHaveBeenCalledWith('host');
  expect(result).toMatchObject(status);
});
it('serializes a concurrent start behind the save and validates again on launch', async () => {
  const { m, validateBrain } = setup(); await m.spawn('host'); h.order = [];
  let close!: () => void;
  h.close = () => new Promise<void>(resolve => { close = resolve; });
  const saving = m.save('host', { brain });
  await vi.waitFor(() => expect(close).toBeDefined());
  const starting = m.spawn('host');
  expect(h.order).not.toContain('persist');
  close(); await saving; await starting;
  expect(h.order.filter(x => x.startsWith('start:'))).toEqual(['start:codex']);
  validateBrain.mockRejectedValueOnce(Error('unavailable'));
  await expect(m.restart('host')).rejects.toThrow('unavailable');
});
it('labels the effective Settings launch even when the stored command says Claude', async () => {
  const { m } = setup({ cli: 'codex', model: brain.model, effort: 'low' }); await m.spawn('host');
  expect(await m.runtimeBrain('host')).toMatchObject({ label: 'Codex', transport: 'exec', command: 'codex' });
});
