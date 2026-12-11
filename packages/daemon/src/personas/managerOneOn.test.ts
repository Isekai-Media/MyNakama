import { beforeEach, expect, it, vi } from 'vitest';
import type { PersonaConfig } from './types.js';

const h = vi.hoisted(() => ({ events: [] as string[], info: vi.fn(), warn: vi.fn(), stopGate: undefined as Promise<void> | undefined }));
vi.mock('../core/logger.js', () => {
  const logger = { info: h.info, warn: h.warn, child: () => logger };
  return { logger };
});
vi.mock('./module.js', () => ({
  PersonaModule: class {
    state = 'stopped';
    constructor(public deps: { persona: PersonaConfig }) {}
    get id() { return this.deps.persona.id; }
    get persona() { return this.deps.persona; }
    updateConfig(p: PersonaConfig) { this.deps.persona = p; }
    async start() { h.events.push(`start:${this.id}`); this.state = 'running'; }
    async restart() { h.events.push(`restart:${this.id}`); this.state = 'running'; }
    stop() { this.state = 'stopped'; }
    async stopAndWait() { h.events.push(`stop:${this.id}`); await h.stopGate; this.state = 'stopped'; h.events.push(`exit:${this.id}`); }
  },
}));
import { PersonaManager } from './manager.js';

const persona = (id: string, enabled: boolean, avatar = false) => ({
  id, enabled, claudeMdPath: 'CLAUDE.md', avatar: { enabled: avatar }, cli: { command: 'claude', args: [], cwd: null, env: {} },
}) as unknown as PersonaConfig;
let saved: PersonaConfig[];
let failWrite = false;
const manager = () => new PersonaManager({
  store: {
    list: async () => structuredClone(saved),
    read: async (id: string) => {
      const p = saved.find((p) => p.id === id);
      if (!p) throw new Error('unknown persona');
      return structuredClone(p);
    },
    update: async (id: string, patch: Partial<PersonaConfig>) => {
      if (failWrite) throw new Error('write failed');
      h.events.push(`save:${id}:${patch.enabled}`);
      const p = saved.find((p) => p.id === id)!;
      Object.assign(p, patch);
      return structuredClone(p);
    },
  } as never,
  bus: {} as never, personasDir: 'personas', sessionsDir: 'sessions',
});
beforeEach(() => {
  saved = [persona('first', true), persona('avatar', true, true), persona('off', false)];
  h.events = []; h.info.mockReset(); h.warn.mockReset(); h.stopGate = undefined; failWrite = false;
});

it('a brain relaunch saves legacy duplicates off before starting one, with one info line', async () => {
  const m = manager();
  await m.relaunchEnabled();
  expect(saved.filter((p) => p.enabled).map((p) => p.id)).toEqual(['avatar']);
  expect(m.runningCount()).toBe(1);
  expect(h.events).toEqual(['save:first:false', 'start:avatar']);
  expect(h.info).toHaveBeenCalledTimes(1);
  expect(h.info.mock.calls[0]![0]).toEqual({ on: 'avatar', off: ['first'] });
  expect(saved[1]!.avatar.enabled).toBe(true);
  // Every later daemon startup resets even the previously selected persona Off.
  h.events = []; h.info.mockClear();
  await manager().syncOnStartup();
  expect(h.events).toEqual(['save:avatar:false']);
  expect(h.info).not.toHaveBeenCalled();
});
it('startup clears every saved On flag without starting or changing any brain selection', async () => {
  saved[0]!.brain = { provider: 'codex', model: 'gpt-6-astra', effort: 'high' };
  const before = structuredClone(saved);
  const m = manager(); await m.syncOnStartup();
  expect(saved).toEqual(before.map(p => ({ ...p, enabled: false })));
  expect(h.events).toEqual(['save:first:false', 'save:avatar:false']);
  expect(m.runningCount()).toBe(0);
});

it('keeps a live-only persona ahead of a stopped enabled avatar on a brain switch', async () => {
  saved = [persona('avatar', true, true), persona('live', false)];
  const m = manager();
  await m.spawn('live'); h.events = [];
  expect(await m.relaunchEnabled()).toEqual([{ id: 'live', ok: true }]);
  expect(h.events).toEqual(['save:avatar:false', 'restart:live']);
  expect(saved.every((p) => !p.enabled)).toBe(true);
  expect(m.runningCount()).toBe(1);
});

it('an explicit wake wins and waits for the old process exit before starting it', async () => {
  saved = [persona('old', true, true), persona('wake', true)]; // a wake only prefers a persona already On
  const m = manager(); await m.spawn('old'); h.events = [];
  let release!: () => void;
  h.stopGate = new Promise<void>((resolve) => { release = resolve; });
  const pending = m.relaunchEnabled('wake');
  await vi.waitFor(() => expect(h.events).toContain('stop:old'));
  expect(h.events).not.toContain('start:wake');
  release();
  expect(await pending).toEqual([{ id: 'wake', ok: true }]);
  expect(h.events.indexOf('exit:old')).toBeLessThan(h.events.indexOf('start:wake'));
  expect(m.get('old')!.persona.enabled).toBe(false);
  expect(m.runningCount()).toBe(1);
});

it('with no enabled or live persona, startup and a brain switch leave all off', async () => {
  saved.forEach((p) => { p.enabled = false; });
  const m = manager(); await m.syncOnStartup();
  expect(await m.relaunchEnabled()).toEqual([]);
  expect(h.events).toEqual([]);
});

it('a failed normalization write prevents any new start', async () => {
  failWrite = true;
  await expect(manager().syncOnStartup()).rejects.toThrow('write failed');
  expect(h.events).toEqual([]);
});

it('an unknown explicit wake leaves the existing choices unchanged', async () => {
  await expect(manager().relaunchEnabled('missing')).rejects.toThrow('unknown persona');
  expect(h.events).toEqual([]);
});
