import { describe, expect, it, vi } from 'vitest';
import { cliReadiness, inputBlock, screenText, WORKSPACE_TRUST_GUIDANCE } from './readiness.js';
import { injectPrompt } from './inject.js';

const ready = '────────\n❯ \n────────\n? for shortcuts';
const trust = 'Accessing workspace:\n❯ No, exit\nYes, I trust this folder';

describe('CLI readiness boundary', () => {
  it.each(['', 'Booting...', '❯ No, exit', 'Login required'])('holds unknown screen %j', (screen) => {
    expect(cliReadiness(screen).state).toBe('starting');
  });

  it('normalizes cursor-rendered word gaps, rows and ANSI decoration', () => {
    expect(screenText('\x1b]0;title\x07\x1b[33mAccessing\x1b[1Cworkspace:\x1b[8;2HYes')).toBe('Accessing workspace:\nYes');
  });

  it('detects trust without granting it and supplies the exact human guidance', () => {
    expect(cliReadiness(trust)).toEqual({ state: 'blocked', reason: 'workspace_trust', detail: WORKSPACE_TRUST_GUIDANCE });
  });

  it('a new trust dialog revokes an earlier ready prompt', () => {
    expect(cliReadiness(`${ready}\n${trust}`).state).toBe('blocked');
  });

  it('a clear to an unknown screen revokes readiness', () => {
    expect(cliReadiness(`${ready}\x1b[2JSigning in...`).state).toBe('starting');
  });

  it('a cleared dialog followed by a ready prompt releases the gate', () => {
    expect(cliReadiness(`${trust}\x1b[2J${ready}`)).toEqual({ state: 'ready' });
  });

  it('a stopped process cannot use a stale ready frame', () => {
    expect(inputBlock({ state: 'stopped', readiness: { state: 'ready' } })).toContain('not_ready');
  });

  it('writes neither text nor Enter when the input gate is blocked', async () => {
    const write = vi.fn();
    await expect(injectPrompt({ id: 'test', write, inputBlock: () => 'workspace_trust' }, 'hello', { delayMs: 0 })).rejects.toThrow('workspace_trust');
    expect(write).not.toHaveBeenCalled();
  });

  it('withholds Enter if a dialog appears during the split-write delay', async () => {
    let screen = ready;
    const writes: string[] = [];
    await expect(injectPrompt({
      id: 'test',
      inputBlock: () => inputBlock({ state: 'running', readiness: cliReadiness(screen) }),
      write: (data) => { writes.push(data); screen = trust; },
    }, 'hello', { delayMs: 0 })).rejects.toThrow('workspace_trust');
    expect(writes).toEqual(['\x1b[200~hello\x1b[201~']);
  });
});

describe('held input boundary', () => {
  const held = '────────\n❯ first line\n  second line\n────────\nreview and press Enter to send';
  it('a multiline held box revokes an old ready frame', () => {
    expect(cliReadiness(ready + '\n' + held)).toMatchObject({ state: 'blocked', reason: 'persona_input_held' });
  });
  it('an empty repaint releases a historical review banner without a clear key', () => {
    expect(cliReadiness(held + '\n' + ready)).toEqual({ state: 'ready' });
  });
  it('a review banner without a complete repaint still blocks input', () => {
    expect(cliReadiness(ready + '\nreview and press Enter to send')).toMatchObject({ reason: 'persona_input_held' });
  });
  it('a running footer cannot masquerade as an empty ready box', () => {
    expect(cliReadiness(ready + '\nesc to interrupt')).toMatchObject({ state: 'starting' });
  });
  it('submits its own reflected paste but withholds Enter for review or changed text', async () => {
    for (const suffix of ['', '\nreview and press Enter to send', '\nesc to interrupt']) {
      let screen = ready;
      const writes: string[] = [];
      const result = injectPrompt({
        id: 'test',
        inputBlock: pendingText => inputBlock({ state: 'running', readiness: cliReadiness(screen) }, pendingText),
        write: data => { writes.push(data); screen = `────────\n❯ hello\n  world\n────────${suffix}`; },
      }, 'hello\nworld', { delayMs: 0 });
      if (suffix) await expect(result).rejects.toThrow();
      else await result;
      expect(writes).toEqual(suffix ? ['\x1b[200~hello\nworld\x1b[201~'] : ['\x1b[200~hello\nworld\x1b[201~', '\r']);
    }
  });
});
