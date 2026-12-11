/** The page's copy of each persona's warm-up (round 1 C), fed by the daemon's hello and its persona.warmup events. */
import { beforeEach, expect, it } from 'vitest';
import { useWarmup } from './warmup.ts';

beforeEach(() => useWarmup.setState({ byId: {} }));

it('an event sets that persona and leaves the others', () => {
  useWarmup.getState().apply({ personaId: 'tovar', status: 'warming' });
  useWarmup.getState().apply({ personaId: 'sable', status: 'failed', detail: 'no reply' });
  useWarmup.getState().apply({ personaId: 'tovar', status: 'ready' });
  expect(useWarmup.getState().byId).toEqual({ tovar: { status: 'ready' }, sable: { status: 'failed', detail: 'no reply' } });
});
it('idle (the persona went Off) removes it', () => {
  useWarmup.getState().apply({ personaId: 'tovar', status: 'failed', detail: 'no reply' });
  useWarmup.getState().apply({ personaId: 'tovar', status: 'idle' });
  expect(useWarmup.getState().byId).toEqual({});
});
it('a hello replaces everything with what the daemon holds now; a daemon that sends none clears it', () => {
  useWarmup.getState().apply({ personaId: 'tovar', status: 'warming' });
  useWarmup.getState().setAll([{ personaId: 'sable', status: 'ready', detail: 'not heard' }]);
  expect(useWarmup.getState().byId).toEqual({ sable: { status: 'ready', detail: 'not heard' } });
  useWarmup.getState().setAll(undefined);
  expect(useWarmup.getState().byId).toEqual({});
});
