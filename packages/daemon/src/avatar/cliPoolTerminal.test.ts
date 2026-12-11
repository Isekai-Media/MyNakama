import { describe, expect, it, vi } from 'vitest';
import { CliPool, type PoolModule } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';

/** A pool module that also carries a terminal (tail + chunk stream), like a PersonaModule. */
class TerminalModule implements PoolModule {
  state = 'stopped';
  pid = 7;
  bytesSeen = 0;
  snapshot = 'boot tail';
  constructor(readonly id: string) {}
  async start(): Promise<void> { this.state = 'running'; }
  stop(): void { this.state = 'stopped'; }
  write(): void {}
  resize(): void {}
  onData(): () => void { return () => undefined; }
  onDecoderBlock(_l: (b: DecoderBlock) => void): () => void { return () => undefined; }
}

function mkPool(createModule: (p: PersonaConfig) => PoolModule) {
  const pool = new CliPool({
    bus: new EventBus(), sessionsDir: '/tmp/s', personasDir: '/tmp/p',
    activePersona: () => ({ id: 'tovar' }) as unknown as PersonaConfig,
    createModule,
  });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 5000 });
  return pool;
}

describe('CliPool.terminal — the voice CLI is visible, read-only', () => {
  it('finds a role CLI by its id once it exists, and never creates one by looking', async () => {
    const created: string[] = [];
    const pool = mkPool((p) => { created.push(p.id); return new TerminalModule(p.id); });
    expect(pool.terminal('tovar.conversation')).toBeUndefined();
    expect(created).toEqual([]); // looking spawned nothing
    pool.warm('conversation');
    await vi.waitFor(() => expect(created).toEqual(['tovar.conversation']));
    const term = pool.terminal('tovar.conversation');
    expect(term?.snapshot).toBe('boot tail');
    expect(typeof term?.onData).toBe('function');
    expect(pool.terminal('tovar')).toBeUndefined(); // the main CLI is the manager's, not the pool's
  });

  // The Open CLI page draws one tab per row of this list. This pins the daemon's half of "a role
  // registered later gets its tab": the row is there at once, and the id it carries is the one the terminal answers to.
  it('a role registered later is listed at once as idle, and its listed id opens its terminal once it has started', async () => {
    const pool = mkPool((p) => new TerminalModule(p.id));
    pool.registerRole({ role: 'scout', label: 'Scout', replyWaitMs: 5000 });
    const idle = pool.list().find((c) => c.role === 'scout');
    expect(idle).toMatchObject({ personaId: 'tovar', cliId: 'tovar.scout', label: 'Scout', state: 'idle' });
    expect(pool.terminal(idle!.cliId)).toBeUndefined(); // never started: nothing to show, and looking starts nothing
    expect(pool.list().find((c) => c.role === 'scout')?.state).toBe('idle');
    pool.warm('scout');
    await vi.waitFor(() => expect(pool.list().find((c) => c.role === 'scout')?.state).toBe('running'));
    const row = pool.list().find((c) => c.role === 'scout')!;
    expect(row.cliId).toBe('tovar.scout');
    expect(pool.terminal(row.cliId)?.snapshot).toBe('boot tail');
    expect(pool.list().filter((c) => c.role === 'scout')).toHaveLength(1); // one row per role, started or not
  });

  it('a module without a terminal surface (a headless double) is not offered', () => {
    const pool = mkPool((p) => ({
      id: p.id, state: 'running', bytesSeen: 0, start: async () => undefined, stop: () => undefined,
      write: () => undefined, onDecoderBlock: () => () => undefined,
    }));
    pool.warm('conversation');
    expect(pool.terminal('tovar.conversation')).toBeUndefined();
  });
});

describe('CliPool: a Brain question at start', () => {
  /** A module whose held session is asking: `question` and `answerQuestion` are PersonaModule's. */
  class AskingModule extends TerminalModule {
    question: { kind: string; words: string } | undefined = { kind: 'folder', words: 'Claude is asking whether to trust a folder: C:\notes.' };
    answered: string[] = [];
    answerQuestion(data: string): boolean { if (!this.question) return false; this.answered.push(data); return true; }
  }
  it('RED: the list names the question while it is up, and the terminal says it and passes a key to the module\'s own gate', async () => {
    let mod: AskingModule | undefined;
    const pool = mkPool((p) => (mod = new AskingModule(p.id)));
    pool.warm('conversation');
    await vi.waitFor(() => expect(mod).toBeDefined());
    expect(pool.list().find((c) => c.role === 'conversation')?.question).toEqual(mod!.question);
    const term = pool.terminal('tovar.conversation')!;
    expect(term.startQuestion?.()).toEqual(mod!.question);
    expect(term.pressQuestionKey?.('\r')).toBe(true);
    mod!.question = undefined;
    expect(term.startQuestion?.()).toBeUndefined();
    expect(term.pressQuestionKey?.('\r')).toBe(false);
    expect(mod!.answered).toEqual(['\r']);
    expect(pool.list().find((c) => c.role === 'conversation')).not.toHaveProperty('question');
  });
});
