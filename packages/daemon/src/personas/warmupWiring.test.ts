/** The warm-up on the real wiring: the real tracker, the real conversation
 *  service and the real CLI pool, joined by the same two functions the daemon's composition root uses. Only the CLI
 *  process and the persona manager's relaunch are stand-ins. Nothing here assumes a cancellation: it has to happen. */
import { describe, expect, it, vi } from 'vitest';
import { PersonaWarmup, type PersonaWarmupEvent } from './warmup.js';
import { brainParticipant, settingsRelaunch } from './warmupWiring.js';
import { ConversationService } from '../avatar/conversation.js';
import { CliPool, type PoolModule } from '../avatar/cliPool.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from './types.js';
import type { DecoderBlock } from './decoder.js';

class FakeCli implements PoolModule {
  state = 'stopped'; pid = 1; bytesSeen = 0; writes: string[] = [];
  private listeners = new Set<(b: DecoderBlock) => void>();
  constructor(readonly id: string, readonly launch: string) {}
  async start(): Promise<void> { this.state = 'running'; }
  stop(): void { this.state = 'stopped'; }
  async stopAndWait(): Promise<void> { this.state = 'stopped'; }
  write(d: string): void { this.writes.push(d); }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  fire(text: string): void { for (const l of [...this.listeners]) l({ kind: 'reply', text, closedAt: Date.now(), fallback: false } as DecoderBlock); }
  get prompts(): number { return this.writes.filter((w) => w !== '\r').length; }
}

function world() {
  let persona = { id: 'tovar', cli: { command: 'claude', args: [] } } as unknown as PersonaConfig;
  const on = new Set(['tovar']);
  const clis: FakeCli[] = [];
  const pool = new CliPool({ bus: new EventBus(), sessionsDir: '/tmp/s', personasDir: '/tmp/p', activePersona: () => (on.has('tovar') ? persona : undefined),
    createModule: (p) => { const cli = new FakeCli(p.id, p.cli.command); clis.push(cli); return cli; } });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 5000 });
  const speak = vi.fn();
  const conversation = new ConversationService({ pool, speak, thinking: vi.fn(), fillerAcks: () => false });
  const events: PersonaWarmupEvent[] = [];
  const isOn = (id: string) => on.has(id);
  const warmup = new PersonaWarmup({ activePersonaId: () => (on.has('tovar') ? 'tovar' : undefined), isOn, warmUp: (o) => conversation.warmUp(o), publish: (e) => events.push(e) });
  const relaunch = vi.fn(async () => { persona = { ...persona, cli: { ...persona.cli, command: 'codex' } }; return [{ id: 'tovar', ok: true }]; });
  const deps = { warmup, isOn, onIds: () => [...on], beginReplacement: (id: string) => pool.beginBrainReplacement(id), launchOf: () => persona, relaunch };
  const prompted = async (cli: () => FakeCli | undefined, count = 1) => { await vi.waitFor(() => expect(cli()?.prompts).toBe(count)); };
  const statuses = () => events.map((e) => e.status);
  return { deps, warmup, speak, events, statuses, clis, on, prompted, relaunch, setBrain: (command: string) => { persona = { ...persona, cli: { ...persona.cli, command } }; } };
}
const flush = () => new Promise((r) => setTimeout(r, 10));

describe('a Settings brain switch while the greeting is still pending', () => {
  it('speaks exactly one greeting, from the new brain, and the old turn is cancelled', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    await w.prompted(() => w.clis[0]);
    const old = w.clis[0]!;
    // The swap: the main session restarts and finishes before the old greeting turn has answered.
    await settingsRelaunch(w.deps)();
    expect(w.relaunch).toHaveBeenCalledTimes(1);
    expect(old.state).toBe('stopped'); // cancelled across the Settings boundary, as the editor path does
    old.fire('Hello from the old brain.'); // a late answer from the old CLI, should it ever come
    await flush();
    expect(w.speak).not.toHaveBeenCalled();
    const fresh = w.clis.at(-1)!;
    expect(fresh).not.toBe(old); expect(fresh.launch).toBe('codex');
    await w.prompted(() => fresh);
    fresh.fire('Hey, what’s up!');
    await vi.waitFor(() => expect(w.speak).toHaveBeenCalledTimes(1));
    expect(w.speak).toHaveBeenCalledWith("Hey, what's up!"); // the brain's curly quote reaches the voice straight (spokenText.ts foldTypography)
    await flush();
    expect(w.statuses()).toEqual(['warming', 'warming', 'ready']); // never a failure line in between
    expect(w.speak).toHaveBeenCalledTimes(1);
  });

  it('after the greeting was spoken, a Settings switch re-warms the new brain quietly', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    await w.prompted(() => w.clis[0]); w.clis[0]!.fire('Hey!');
    await vi.waitFor(() => expect(w.speak).toHaveBeenCalledTimes(1));
    await settingsRelaunch(w.deps)();
    const fresh = w.clis.at(-1)!;
    await w.prompted(() => fresh); fresh.fire('Hey again!');
    await vi.waitFor(() => expect(w.statuses().at(-1)).toBe('ready'));
    expect(w.speak).toHaveBeenCalledTimes(1);
  });

  it('a switch that leaves the persona Off clears its line and warms nothing', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    await w.prompted(() => w.clis[0]);
    w.relaunch.mockImplementationOnce(async () => { w.on.delete('tovar'); return [{ id: 'tovar', ok: false, message: 'refused' }]; });
    await settingsRelaunch(w.deps)();
    await flush();
    expect(w.statuses()).toEqual(['warming', 'idle']);
    expect(w.speak).not.toHaveBeenCalled();
  });
});

describe('a cancellation that settles during a hold publishes no failure', () => {
  it('Off while the greeting is pending: warming, then idle, and nothing in between', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    await w.prompted(() => w.clis[0]);
    const roles = await brainParticipant(w.deps)('tovar'); // the stop's replacement: cancels the turn and drains it
    await flush(); // the cancelled warm-up has reported by now, inside the hold
    expect(w.statuses()).toEqual(['warming']);
    w.on.delete('tovar'); w.warmup.wentOff('tovar'); // the session's exit, mid-hold
    roles.release();
    await flush();
    expect(w.statuses()).toEqual(['warming', 'idle']);
    expect(w.speak).not.toHaveBeenCalled();
  });

  it('an editor brain save while the greeting is pending: the owed greeting is spoken once by the new brain, with no failure line', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    await w.prompted(() => w.clis[0]);
    const old = w.clis[0]!;
    const roles = await brainParticipant(w.deps)('tovar');
    await flush();
    expect(w.statuses()).toEqual(['warming']);
    w.warmup.wentOff('tovar'); // the old main session's exit inside the replacement: not an Off
    w.setBrain('codex');
    await roles.restart({ id: 'tovar', cli: { command: 'codex', args: [] } } as unknown as PersonaConfig);
    roles.release();
    const fresh = w.clis.at(-1)!;
    expect(fresh).not.toBe(old);
    await w.prompted(() => fresh); fresh.fire('Hey, what’s up!');
    await vi.waitFor(() => expect(w.speak).toHaveBeenCalledTimes(1));
    await flush();
    expect(w.statuses()).toEqual(['warming', 'warming', 'ready']);
  });

  it('a hold that ends still On with nothing restarted warms again, because its turn was cancelled', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    await w.prompted(() => w.clis[0]);
    const roles = await brainParticipant(w.deps)('tovar');
    await flush();
    roles.release(); // a stop that failed: the persona stays on
    // The same role CLI, started again, is sent the greeting turn a second time (the first was cancelled).
    await w.prompted(() => w.clis.at(-1), w.clis.length === 1 ? 2 : 1);
    w.clis.at(-1)!.fire('Hey!');
    await vi.waitFor(() => expect(w.speak).toHaveBeenCalledTimes(1));
    expect(w.statuses()).not.toContain('failed');
  });

  it('a persona that is Off takes no hold: its replacement warms nothing', async () => {
    const w = world();
    w.on.delete('tovar');
    const roles = await brainParticipant(w.deps)('tovar');
    roles.release();
    await flush();
    expect(w.events).toEqual([]);
  });
});
