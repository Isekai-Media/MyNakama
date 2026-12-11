/**
 * The written screen: the painted rows with every dim cell blank, on the
 * same xterm the conversation terminal runs. Claude Code 2.1.337 greys a guessed next prompt into its empty composer
 * with SGR 2 (measured live: every cell of the suggestion `isDim()`, the prompt mark not); written text is not dim.
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import type { Terminal as XTerm } from '@xterm/xterm';
import { writtenRow } from './terminal.js';

const { Terminal } = createRequire(import.meta.url)('@xterm/xterm') as { Terminal: typeof XTerm };

/** Paints `bytes` on a fresh 120-column terminal and gives each row as painted and as written. */
async function paint(bytes: string): Promise<{ painted: string[]; written: string[] }> {
  const screen = new Terminal({ cols: 120, rows: 6, allowProposedApi: true });
  await new Promise<void>((done) => screen.write(bytes, done));
  const b = screen.buffer.active, rows = Array.from({ length: screen.rows }, (_, i) => b.getLine(b.baseY + i)!);
  const out = { painted: rows.map((line) => line.translateToString(true)), written: rows.map(writtenRow) };
  screen.dispose();
  return out;
}

describe('the written row', () => {
  it('a dim suggestion behind a written prompt mark is blank as written', async () => {
    const { painted, written } = await paint('❯ \x1b[2mI love playing games with chat\x1b[22m');
    expect(painted[0]).toBe('❯ I love playing games with chat');
    expect(written[0]).toBe('❯');
  });

  it('written text stays, coloured or not; only the dim cells go', async () => {
    const { written } = await paint('\x1b[38;2;153;153;153m❯ \x1b[38;2;255;255;255mhello\x1b[0m \x1b[2mghost\x1b[22m end');
    expect(written[0]).toBe('❯ hello       end');
  });

  it('a wide character keeps its place: the row lines up with the painted one', async () => {
    const { painted, written } = await paint('🎤 Reply \x1b[2mgrey\x1b[22m');
    expect(painted[0]).toBe('🎤 Reply grey');
    expect(written[0]).toBe('🎤 Reply');
    // A dim wide character (two cells) is two blanks, so what follows keeps its column.
    const both = await paint('\x1b[2m漢\x1b[22m x');
    expect(both.painted[0]).toBe('漢 x');
    expect(both.written[0]).toBe('   x');
  });

  it('an empty row is empty', async () => {
    const { written } = await paint('');
    expect(written).toEqual(['', '', '', '', '', '']);
  });
});
