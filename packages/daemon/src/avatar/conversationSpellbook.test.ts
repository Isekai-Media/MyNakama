/** The spellbook in the boot brief: the warm-up turn, built before any provider's
 *  transport, carries the chapters of the built book, so Claude, Codex and Grok get the same list. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ConversationService } from './conversation.js';
import { CliPool, type PoolModule } from './cliPool.js';
import { EventBus } from '../core/eventBus.js';
import type { PersonaConfig } from '../personas/types.js';
import type { DecoderBlock } from '../personas/decoder.js';
import { SPELL_SURFACE, buildSpellbook } from '../brain/spellbook.js';
import { skillChapters, spellbookBrief } from '../brain/spellbookSkills.js';

class FakeCli implements PoolModule {
  state = 'stopped'; pid = 1; bytesSeen = 0; writes: string[] = [];
  private listeners = new Set<(b: DecoderBlock) => void>();
  constructor(readonly id: string) {}
  async start(): Promise<void> { this.state = 'running'; }
  stop(): void { this.state = 'stopped'; }
  write(d: string): void { this.writes.push(d); }
  onDecoderBlock(l: (b: DecoderBlock) => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  fire(text: string): void { for (const l of [...this.listeners]) l({ kind: 'reply', text, closedAt: Date.now(), fallback: false } as DecoderBlock); }
  get prompts(): string[] { return this.writes.filter((w) => w !== '\r').map((w) => w.replace('\x1b[200~', '').replace('\x1b[201~', '')); }
}

const DRAGON = JSON.parse(readFileSync(new URL('../brain/__fixtures__/dragon-upgraded-1.2.0.spellbook.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const chapters = skillChapters(buildSpellbook(DRAGON, SPELL_SURFACE));

function world(spellbook?: () => string) {
  let cli!: FakeCli;
  const pool = new CliPool({ bus: new EventBus(), sessionsDir: '/tmp/s', personasDir: '/tmp/p', activePersona: () => ({ id: 'tovar' } as unknown as PersonaConfig),
    createModule: (p) => (cli = new FakeCli(p.id)) });
  pool.registerRole({ role: 'conversation', label: 'Conversation (mic)', replyWaitMs: 5000 });
  const svc = new ConversationService({ pool, speak: vi.fn(), thinking: vi.fn(), onTurn: vi.fn(), fillerAcks: () => false, canSpeak: () => true, ...(spellbook ? { spellbook } : {}) });
  return { svc, cli: () => cli, prompt: async () => { await vi.waitFor(() => expect(cli?.prompts.length).toBe(1)); return cli.prompts[0]!; } };
}

describe('the boot brief lists the spellbook', () => {
  it('every chapter, and how to answer "what spells do you have for notes"', async () => {
    const w = world(() => spellbookBrief(chapters));
    const warm = w.svc.warmUp({ greet: false });
    const prompt = await w.prompt();
    for (const c of chapters) expect(prompt).toContain(`• ${c.id} (${c.title})`);
    expect(prompt).toContain('Asked what spells you have for something, answer from the chapter that covers it');
    const notesRow = prompt.split('\n').find((l) => l.startsWith('• notes ('))!;
    expect(notesRow).toContain('remember');
    w.cli().fire('Ready.');
    await expect(warm).resolves.toMatchObject({ ok: true });
  });
  it('a spellbook that fails leaves the brief without it, and the warm-up still runs', async () => {
    const w = world(() => { throw new Error('disk'); });
    const warm = w.svc.warmUp({ greet: false });
    expect(await w.prompt()).not.toContain('Your spellbook has');
    w.cli().fire('Ready.');
    await expect(warm).resolves.toMatchObject({ ok: true });
  });
});
