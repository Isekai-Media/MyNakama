/** A persona's warm-up across its On session: one greeting per On, a quiet re-warm on a brain
 *  switch, a plain line when it fails, and nothing at all after Off. */
import { describe, expect, it, vi } from 'vitest';
import { PersonaWarmup, WARMUP_FAILED_PREFIX, WARMUP_UNHEARD_DETAIL, type PersonaWarmupEvent, type WarmUpResult } from './warmup.js';
import { noAnswerYetLine, serverBusyLine } from '../cli/providers/conversation/refusal.js';

function world(opts: { active?: string; on?: string[] } = {}) {
  const pending: Array<{ greet: boolean; settle: (r: WarmUpResult) => void; fail: (e: Error) => void }> = [];
  const events: PersonaWarmupEvent[] = [];
  const on = new Set(opts.on ?? ['tovar']);
  const warmUp = vi.fn((o: { greet: boolean; current: () => boolean }) => new Promise<WarmUpResult>((settle, fail) => { pending.push({ greet: o.greet, settle, fail }); }));
  const warmup = new PersonaWarmup({
    activePersonaId: () => opts.active ?? 'tovar',
    isOn: (id) => on.has(id),
    warmUp,
    publish: (e) => events.push(e),
  });
  const last = () => events.at(-1)!;
  const statuses = () => events.map((e) => e.status);
  return { warmup, warmUp, pending, events, last, statuses, on };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('On', () => {
  it('warms up with a greeting, and reads warming, then ready', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    expect(w.warmUp).toHaveBeenCalledWith(expect.objectContaining({ greet: true }));
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'warming' });
    w.pending[0]!.settle({ ok: true, spoken: true }); await flush();
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'ready' });
    expect(w.warmup.snapshot()).toEqual([{ personaId: 'tovar', status: 'ready' }]);
  });
  it('a greeting nobody could hear is ready, with a line saying so', async () => {
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.settle({ ok: true, spoken: false }); await flush();
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'ready', detail: WARMUP_UNHEARD_DETAIL });
  });
  it('a persona the conversation CLI does not belong to is left alone', () => {
    const w = world({ active: 'other' });
    w.warmup.cameOn('tovar');
    expect(w.warmUp).not.toHaveBeenCalled(); expect(w.events).toEqual([]);
  });
});

describe('a failed warm-up shows a plain line', () => {
  it.each([
    ['the CLI did not reply in time'],
    ['spawn codex ENOENT'],
    ['the CLI answered without a greeting'],
  ])('%s', async (error) => {
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.settle({ ok: false, error }); await flush();
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'failed', detail: `${WARMUP_FAILED_PREFIX} ${error}.` });
  });
  it('a warm-up that throws is a failure too', async () => {
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.fail(new Error('pool gone')); await flush();
    expect(w.last().status).toBe('failed'); expect(w.last().detail).toContain('pool gone');
  });
});

describe('a brain switch while On', () => {
  it('re-warms quietly: no second greeting', async () => {
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.settle({ ok: true, spoken: true }); await flush();
    w.warmup.brainChanged('tovar');
    expect(w.warmUp).toHaveBeenLastCalledWith(expect.objectContaining({ greet: false }));
    expect(w.last().status).toBe('warming');
    w.pending[1]!.settle({ ok: true, spoken: false }); await flush();
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'ready' }); // quiet by design: no "not heard" line
    expect(w.warmUp.mock.calls.filter(([o]) => o.greet)).toHaveLength(1);
  });
  it('a switch that lands before the greeting was spoken still owes the one greeting, and the old run is ignored', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    w.warmup.brainChanged('tovar');
    expect(w.warmUp).toHaveBeenLastCalledWith(expect.objectContaining({ greet: true }));
    w.pending[0]!.settle({ ok: false, error: 'Brain changed; the old turn was cancelled.' }); await flush();
    expect(w.last().status).toBe('warming'); // the cancelled run reports nothing
    w.pending[1]!.settle({ ok: true, spoken: true }); await flush();
    expect(w.last().status).toBe('ready');
    w.warmup.brainChanged('tovar');
    expect(w.warmUp).toHaveBeenLastCalledWith(expect.objectContaining({ greet: false }));
  });
  it('does nothing for a persona that is Off', () => {
    const w = world({ on: [] });
    w.warmup.brainChanged('tovar');
    expect(w.warmUp).not.toHaveBeenCalled();
  });
});

describe('a brain replacement stops and restarts the session', () => {
  it('the stop in the middle is not an Off: the line stays, then the new brain is warmed quietly', async () => {
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.settle({ ok: true, spoken: true }); await flush();
    const done = w.warmup.hold('tovar');
    w.warmup.wentOff('tovar'); // the old session's exit
    expect(w.last().status).toBe('ready');
    done(true);
    expect(w.warmUp).toHaveBeenLastCalledWith(expect.objectContaining({ greet: false }));
    expect(w.statuses()).toEqual(['warming', 'ready', 'warming']);
  });
  it('a replacement during the first warm-up keeps the owed greeting', () => {
    const w = world();
    w.warmup.cameOn('tovar');
    const done = w.warmup.hold('tovar');
    w.warmup.wentOff('tovar');
    done(true);
    expect(w.warmUp).toHaveBeenLastCalledWith(expect.objectContaining({ greet: true }));
  });
  it('a hold that ends with the persona Off is an Off: the line is cleared and nothing is warmed', async () => {
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.settle({ ok: true, spoken: true }); await flush();
    const done = w.warmup.hold('tovar');
    w.on.delete('tovar'); w.warmup.wentOff('tovar');
    done(false);
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'idle' });
    expect(w.warmUp).toHaveBeenCalledTimes(1);
  });
  it('a hold that ends still On without a restart warms nothing and keeps the line', async () => {
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.settle({ ok: true, spoken: true }); await flush();
    w.warmup.hold('tovar')(false);
    expect(w.warmUp).toHaveBeenCalledTimes(1); expect(w.last().status).toBe('ready');
  });
});

describe('the claim on the greeting, asked by the turn at the moment of speaking', () => {
  it('holds for the current run, and is lost to a newer run, a hold, or Off', () => {
    const w = world();
    w.warmup.cameOn('tovar');
    const first = w.warmUp.mock.calls[0]![0].current;
    expect(first()).toBe(true);
    w.warmup.brainChanged('tovar');
    const second = w.warmUp.mock.calls[1]![0].current;
    expect(first()).toBe(false); expect(second()).toBe(true);
    const done = w.warmup.hold('tovar');
    expect(second()).toBe(false);
    done(true);
    const third = w.warmUp.mock.calls[2]![0].current;
    expect(third()).toBe(true);
    w.warmup.wentOff('tovar');
    expect(third()).toBe(false);
  });
  it('a result that arrives during a hold publishes nothing, whatever it says', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    const done = w.warmup.hold('tovar');
    w.pending[0]!.settle({ ok: false, error: 'Brain changed; the old turn was cancelled.' }); await flush();
    expect(w.statuses()).toEqual(['warming']);
    done(true);
    expect(w.warmUp).toHaveBeenLastCalledWith(expect.objectContaining({ greet: true }));
  });
});

describe('Off', () => {
  it('clears the line, and an in-flight warm-up that answers afterwards changes nothing', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    w.on.delete('tovar'); w.warmup.wentOff('tovar');
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'idle' });
    w.pending[0]!.settle({ ok: true, spoken: true }); await flush();
    expect(w.last().status).toBe('idle'); expect(w.warmup.snapshot()).toEqual([]);
  });
  it('says nothing for a persona that was never warmed', () => {
    const w = world();
    w.warmup.wentOff('tovar');
    expect(w.events).toEqual([]);
  });
  it('a second On after Off greets again', async () => {
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.settle({ ok: true, spoken: true }); await flush();
    w.warmup.wentOff('tovar');
    w.warmup.cameOn('tovar');
    expect(w.warmUp).toHaveBeenLastCalledWith(expect.objectContaining({ greet: true }));
    expect(w.statuses()).toEqual(['warming', 'ready', 'idle', 'warming']);
  });
});

describe('a safety stop of the conversation', () => {
  const START = 'Safety check failed at start: the code runner answered. Codex was closed.';
  const TURN = 'Safety stop: Codex tried to use a helper agent (collaboration.spawn_agent), which Nakama does not allow.';

  it('a refusal at start is the line, word for word, with no warm-up preamble', () => {
    const w = world();
    w.warmup.cameOn('tovar');
    w.warmup.safetyStop('tovar', START, 'start');
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'failed', detail: START });
    expect(w.last().detail).not.toContain(WARMUP_FAILED_PREFIX);
  });

  it('the refusal survives the Off that follows it, for a panel that connects later too', () => {
    const w = world();
    w.warmup.cameOn('tovar');
    w.warmup.safetyStop('tovar', START, 'start');
    w.on.delete('tovar');
    w.warmup.wentOff('tovar');
    expect(w.last()).toMatchObject({ status: 'failed', detail: START });
    expect(w.warmup.snapshot()).toEqual([{ personaId: 'tovar', status: 'failed', detail: START }]);
  });

  it('the warm-up that was in flight reports nothing over it', async () => {
    const w = world();
    w.warmup.cameOn('tovar');
    w.warmup.safetyStop('tovar', START, 'start');
    w.pending[0]!.settle({ ok: false, error: START }); await flush();
    expect(w.last()).toMatchObject({ status: 'failed', detail: START });
    w.pending[0]!.settle({ ok: true, spoken: true }); await flush();
    expect(w.statuses()).not.toContain('ready');
  });

  it('the next On starts clean: warming, and the old line is gone', () => {
    const w = world();
    w.warmup.cameOn('tovar');
    w.warmup.safetyStop('tovar', START, 'start');
    w.warmup.wentOff('tovar');
    w.warmup.cameOn('tovar');
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'warming' });
  });

  it('a stop in the middle of a conversation shows its line while the persona is On, and Off forgets it', () => {
    const w = world();
    w.warmup.cameOn('tovar');
    w.pending[0]!.settle({ ok: true, spoken: true });
    w.warmup.safetyStop('tovar', TURN, 'turn');
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'failed', detail: TURN });
    w.warmup.wentOff('tovar');
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'idle' });
  });
});

describe('Codex busy on its servers (429): the warm-up waits it out', () => {
  it('RED: the busy line is shown word for word, with no "did not finish" preamble', async () => {
    const busy = serverBusyLine('Codex');
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.settle({ ok: false, error: busy }); await flush();
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'failed', detail: busy });
    expect(w.last().detail).not.toMatch(/warm-up|did not finish/i);
  });
});

describe('a Codex turn that times out', () => {
  it('RED: the pool\'s plain line is shown word for word, never "the warm-up did not finish"', async () => {
    const line = noAnswerYetLine('Codex');
    const w = world();
    w.warmup.cameOn('tovar'); w.pending[0]!.settle({ ok: false, error: line }); await flush();
    expect(w.last()).toEqual({ type: 'persona.warmup', personaId: 'tovar', status: 'failed', detail: line });
    expect(w.last().detail).not.toMatch(/warm-up|did not finish/i);
  });
});
