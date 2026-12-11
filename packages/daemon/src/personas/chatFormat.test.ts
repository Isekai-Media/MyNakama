/**
 * A persona the user makes answers chat (Nakama ships no starter persona). The reply markers the decoder
 * reads used to reach the chat CLI only through the persona's own notes, and only a shipped persona's notes held them:
 * a persona made in the app went silent in chat. The daemon now writes the markers into every terminal role's notes
 * file from the one `markerRules`, so a persona's notes carry only its personality.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventBus } from '../core/eventBus.js';
import { PERSONA_INSTRUCTIONS_FLAG } from '../cli/providers/claude/guard.js';
import { markerRules, PRIVACY_NOTE } from '../cli/providers/turnPrompt.js';
import { PersonaStore } from './store.js';
import type { DecoderBlock } from './decoder.js';

const term = vi.hoisted(() => ({ args: [] as string[], data: [] as Array<(chunk: string) => void> }));
vi.mock('../cli/pty/client.js', () => ({ spawnPtyProcess: (o: { args: string[] }) => {
  term.args = o.args;
  const events = new EventEmitter();
  return { pid: 4244, pty: { cols: 120 }, resize() {}, write() {}, kill: () => { events.emit('exit', { exitCode: 0 }); },
    onData: (listener: (chunk: string) => void) => { term.data.push(listener); return () => undefined; },
    onExit: (listener: (...a: unknown[]) => void) => { events.on('exit', listener); return () => events.off('exit', listener); } };
} }));
vi.mock('../cli/resolve.js', () => ({ resolveSpawn: async (command: string, args: string[]) => ({ command, args, requested: command }) }));
import { PersonaModule } from './module.js';

const COOLDOWNS = { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 };
let root: string;
let mod: PersonaModule | undefined;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'nakama-chat-format-')); term.args = []; term.data = []; });
afterEach(async () => { await mod?.stopAndWait().catch(() => undefined); mod = undefined; await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 }); });

/** A persona made the way the app makes one (the store's create), with the notes the user wrote, or none. */
async function madePersona(notes: string | null) {
  const store = new PersonaStore({ personasDir: join(root, 'personas'), defaults: () => ({ cooldowns: COOLDOWNS }) });
  await store.ensureFolder();
  const persona = await store.create({ name: 'Tovar' });
  const cwd = join(root, 'personas', persona.id);
  if (notes !== null) await writeFile(join(cwd, 'CLAUDE.md'), notes, 'utf8');
  persona.cli = { ...persona.cli, command: 'claude', args: [], env: { CLAUDE_CONFIG_DIR: join(root, 'config') } };
  return { persona, cwd };
}

async function chatSeat(notes: string | null, safeOn = true) {
  const { persona, cwd } = await madePersona(notes);
  mod = new PersonaModule({ persona, bus: new EventBus(), cwd, sessionsDir: join(root, 'logs'), safeMode: () => safeOn });
  await mod.start();
  const at = term.args.indexOf(PERSONA_INSTRUCTIONS_FLAG);
  expect(at).toBeGreaterThan(-1);
  return { persona, text: await readFile(term.args[at + 1]!, 'utf8') };
}

it.each([
  ['no notes file at all', null],
  ['notes holding only a personality section', '## Personality\nDry, warm, and short. Never a lecture.\n'],
])('a made persona with %s: the chat seat is told the reply markers, from the one markerRules, before the privacy note', async (_name, notes) => {
  const { persona, text } = await chatSeat(notes);
  const rules = markerRules(persona.responseFormat);
  expect(text.split(rules)).toHaveLength(2);
  expect(text.indexOf(rules)).toBeLessThan(text.indexOf(PRIVACY_NOTE));
  expect(text.trimEnd().endsWith(PRIVACY_NOTE)).toBe(true);
  if (notes) expect(text.indexOf('## Personality')).toBe(0);
});

// Safe mode off here: on, a Claude terminal's reply also waits on the CLI's own session record (personas/module
// `release`), which this harness has no CLI to write. The markers reach the seat by the same file either way.
it('a chat mention answered in the format the seat was told is decoded as the persona\'s reply', async () => {
  const { persona, text } = await chatSeat('## Personality\nDry, warm, and short.\n', false);
  const { openMarker, closeMarker } = persona.responseFormat;
  // The answer is written exactly as the notes file shows the model: the open marker, the answer, the close marker.
  expect(text).toContain(`${openMarker}\nYour answer\n${closeMarker}`);
  const blocks: DecoderBlock[] = [];
  mod!.onDecoderBlock((block) => blocks.push(block));
  for (const feed of term.data) feed(`${openMarker}\nHello, chat. Glad you are here.\n${closeMarker}\n`);
  await vi.waitFor(() => expect(blocks.map((b) => [b.kind, b.text])).toEqual([['reply', 'Hello, chat. Glad you are here.']]));
});
