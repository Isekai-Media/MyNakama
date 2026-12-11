/**
 * A view of the held session's terminal asks for its panel's grid: the
 * newest ask is applied only while the session is ready and no turn is open, so the CLI never repaints in the middle
 * of a delivery or an answer. The record, not the screen, still ends every turn.
 */
import { describe, expect, it, vi } from 'vitest';
import type { PtySpawnOptions } from '../../pty/client.js';
import type { TurnSessionOptions } from '../types.js';
import { HeldConversationSession, type HeldTurn } from './session.js';
import { CONVERSATION_TERMINAL, type ConversationTerminal } from './terminal.js';
import { CONVERSATION_GRID, conversationGridFits } from './grid.js';

const IDLE = 'composer> ';

/** A terminal that only records what it was told: its screen is always the empty composer. */
class FakeTerminal implements ConversationTerminal {
  cols: number = CONVERSATION_TERMINAL.cols;
  rows: number = CONVERSATION_TERMINAL.rows;
  readonly resizes: Array<[number, number]> = [];
  snapshot = '';
  exited = true;
  pid = 1;
  onScreen: (() => void) | undefined;
  screen = IDLE;
  async start(_options: PtySpawnOptions): Promise<void> { this.exited = false; }
  text(): string { return this.screen; }
  write(_text: string): void { /* typed lines are the turn's business, not this test's */ }
  async close(): Promise<void> { this.exited = true; }
  resize(cols: number, rows: number): void { this.resizes.push([cols, rows]); this.cols = cols; this.rows = rows; }
  onOutput(_listener: (chunk: string) => void): () => void { return () => {}; }
}

class TestSession extends HeldConversationSession {
  protected readonly name = 'Test';
  protected readonly noComposer = 'no composer';
  protected readonly reader = { poll: async () => {} };
  constructor(terminal: FakeTerminal) {
    super({ onReply: () => {}, onError: () => {} } as unknown as TurnSessionOptions, { terminal, startupMs: 500, idlePollMs: 150 });
  }
  protected async prepare(): Promise<PtySpawnOptions> { return { command: 'x', args: [], cwd: '.' } as unknown as PtySpawnOptions; }
  protected composerIdle(screen: string): boolean { return screen === IDLE; }
  protected composerHoldsPaste(): boolean { return false; }
  protected openTurn(text: string): HeldTurn { return { text, received: false }; }
  protected async cleanup(): Promise<void> {}
  /** Open a turn as a delivered line does, without typing anything. */
  openForTest(): void { this.pending = { text: 'hi', received: true }; }
  /** The record ended the turn. */
  endForTest(): void { this.pending = undefined; }
}

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * How long a test waits for a resize that MUST land before it fails: the session applies it on its own real
 * timers, which a loaded whole run can delay past any fixed sleep. A "nothing is resized" check still sleeps.
 */
const RESIZE_DEADLINE_MS = 2000;
const untilResized = (assertion: () => void) => vi.waitFor(assertion, { timeout: RESIZE_DEADLINE_MS, interval: 5 });

describe('the held session takes its view\'s grid between turns only', () => {
  it('before the session is ready the ask waits; once ready it is applied', async () => {
    const terminal = new FakeTerminal();
    const session = new TestSession(terminal);
    session.view!.resize!(160, 48);
    expect(terminal.resizes).toEqual([]);
    await session.start();
    await untilResized(() => expect(terminal.resizes).toEqual([[160, 48]]));
    expect([session.view!.cols, session.view!.rows]).toEqual([160, 48]);
    session.stop();
  });

  it('idle: applied at once; the same grid again tells the terminal nothing', async () => {
    const terminal = new FakeTerminal();
    const session = new TestSession(terminal);
    await session.start();
    session.view!.resize!(100, 40);
    expect(terminal.resizes).toEqual([[100, 40]]);
    session.view!.resize!(100, 40);
    await tick(200);
    expect(terminal.resizes).toEqual([[100, 40]]);
    session.stop();
  });

  it('during a turn nothing is resized; the newest ask lands after the turn ends', async () => {
    const terminal = new FakeTerminal();
    const session = new TestSession(terminal);
    await session.start();
    session.openForTest();
    session.view!.resize!(90, 30);
    session.view!.resize!(150, 70);
    await tick(400);
    expect(terminal.resizes).toEqual([]);
    session.endForTest();
    await untilResized(() => expect(terminal.resizes).toEqual([[150, 70]]));
    session.stop();
  });

  it('a grid the terminal does not take is dropped (0×0 from a hidden tab, beyond the limits)', async () => {
    const terminal = new FakeTerminal();
    const session = new TestSession(terminal);
    await session.start();
    for (const [c, r] of [[0, 0], [19, 30], [80, 4], [401, 30], [80, 201], [80.5, 30]] as const) session.view!.resize!(c, r);
    await tick(200);
    expect(terminal.resizes).toEqual([]);
    session.stop();
  });

  it('a tall panel fits: the grid reaches 200 rows and 400 columns', () => {
    expect(CONVERSATION_GRID).toEqual({ minCols: 20, maxCols: 400, minRows: 5, maxRows: 200 });
    expect(conversationGridFits(120, 110)).toBe(true);
    expect(conversationGridFits(400, 200)).toBe(true);
    expect(conversationGridFits(401, 200)).toBe(false);
  });
});
