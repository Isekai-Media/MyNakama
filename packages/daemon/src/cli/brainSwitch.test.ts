import { expect, it, vi } from 'vitest';
import { BrainSwitch } from './brainSwitch.js';

const deferred = () => { let resolve!: () => void; const promise = new Promise<void>((r) => { resolve = r; }); return { promise, resolve }; };

it('relaunches on the new brain, then starts the companion self-check without waiting for it', async () => {
  const check = deferred();
  const order: string[] = [];
  const brain = new BrainSwitch({
    relaunch: async () => { order.push('relaunch'); return [{ id: 'dragon', ok: true }, { id: 'sable', ok: true }]; },
    companionId: async () => 'dragon',
    check: async (id) => { order.push(`check ${id}`); await check.promise; },
  });
  const swap = await brain.swap();
  expect(swap).toEqual({ relaunched: ['dragon', 'sable'], refused: [], checking: 'dragon' });
  expect(order).toEqual(['relaunch', 'check dragon']);
  check.resolve();
});

it('a refused companion is reported and not checked', async () => {
  const check = vi.fn(async () => {});
  const brain = new BrainSwitch({
    relaunch: async () => [{ id: 'dragon', ok: false, message: 'Update Grok to 1.0.60 or newer.' }],
    companionId: async () => 'dragon',
    check,
  });
  expect(await brain.swap()).toEqual({ relaunched: [], refused: [{ id: 'dragon', message: 'Update Grok to 1.0.60 or newer.' }], checking: null });
  expect(check).not.toHaveBeenCalled();
});

it('a failing self-check never fails the swap (the check reports itself)', async () => {
  const brain = new BrainSwitch({
    relaunch: async () => [{ id: 'dragon', ok: true }],
    companionId: async () => 'dragon',
    check: async () => { throw Object.assign(new Error('A CLI self-check is already running.'), { statusCode: 409 }); },
  });
  await expect(brain.swap()).resolves.toMatchObject({ checking: 'dragon' });
});

it('two quick switches run one after the other, never interleaved', async () => {
  const gate = deferred();
  const order: string[] = [];
  let n = 0;
  const brain = new BrainSwitch({
    relaunch: async () => { const i = ++n; order.push(`start ${i}`); if (i === 1) await gate.promise; order.push(`end ${i}`); return []; },
    companionId: async () => undefined,
    check: async () => {},
  });
  const first = brain.swap();
  const second = brain.swap();
  await Promise.resolve();
  gate.resolve();
  await Promise.all([first, second]);
  expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
});

it('wakes the companion only when asked (a first run), never on a later switch', async () => {
  const relaunch = vi.fn(async () => [{ id: 'tovar', ok: true }]);
  const brain = new BrainSwitch({ relaunch, companionId: async () => 'tovar', check: async () => {} });
  await brain.swap({ wakeCompanion: true });
  await brain.swap();
  expect(relaunch.mock.calls).toEqual([['tovar'], [undefined]]);
});
