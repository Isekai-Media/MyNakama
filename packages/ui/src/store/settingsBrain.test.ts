/** The Personas page's read of the Settings brain (round 1 A, review round 1): three states kept apart, a deadline,
 *  and a second read that recovers. The store is driven for real here; nothing about the read is mocked but the fetch. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ get: vi.fn(), runtime: { state: 'stopped' } }));
vi.mock('../api/cli.ts', () => ({ getCompanionCli: h.get }));
vi.mock('./runtime.ts', () => ({ useRuntime: (select: any) => select({ byId: { host: h.runtime } }) }));
import { SETTINGS_BRAIN_READ_TIMEOUT_MS, useSettingsBrain } from './settingsBrain.ts';
import { personaCliLabel } from '../adapters/personas.ts';

/** The owner's shape, inheriting: the legacy command says Claude, no brain of its own. */
const inheriting = { id: 'host', name: 'Host', cli: { command: 'claude', args: [] } } as any;
const ownBrain = { ...inheriting, brain: { provider: 'grok', model: 'm', effort: 'low' } };
const codex = { cli: 'codex', model: null, effort: null };
const label = (persona = inheriting) => personaCliLabel(persona, useSettingsBrain.getState().state);

beforeEach(() => { vi.useFakeTimers(); h.get.mockReset(); useSettingsBrain.getState().forget(); });
afterEach(() => { vi.useRealTimers(); });

it('a read that answers names the Settings provider; one that answers with nothing saved names the own CLI', async () => {
  h.get.mockResolvedValue({ choice: codex });
  await useSettingsBrain.getState().read();
  expect(useSettingsBrain.getState().state).toEqual({ status: 'read', choice: codex });
  expect(label()).toBe('Codex CLI');
  h.get.mockResolvedValue({ choice: null });
  await useSettingsBrain.getState().read();
  expect(label()).toBe('Claude Code');
});

it('a failed read names no CLI: Settings runs Codex, the legacy command says Claude, the card says Unavailable', async () => {
  h.get.mockRejectedValue(new Error('Service Unavailable'));
  await useSettingsBrain.getState().read();
  expect(useSettingsBrain.getState().state).toEqual({ status: 'unavailable' });
  expect(label()).toBe('Unavailable');
  expect(label(ownBrain)).toBe('Grok CLI'); // a persona with its own brain never needed the read
});

it('a read that never settles is unavailable after the deadline, and its request is aborted', async () => {
  h.get.mockReturnValue(new Promise(() => undefined));
  const reading = useSettingsBrain.getState().read();
  await vi.advanceTimersByTimeAsync(SETTINGS_BRAIN_READ_TIMEOUT_MS - 1);
  expect(useSettingsBrain.getState().state).toEqual({ status: 'reading' });
  expect(label()).toBe('…');
  await vi.advanceTimersByTimeAsync(1);
  await reading;
  expect(useSettingsBrain.getState().state).toEqual({ status: 'unavailable' });
  expect((h.get.mock.calls[0]![0] as AbortSignal).aborted).toBe(true);
  expect(label()).toBe('Unavailable');
});

it('recovery: reading again after a failure shows the Settings provider', async () => {
  h.get.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ choice: codex });
  await useSettingsBrain.getState().read();
  expect(label()).toBe('Unavailable');
  const again = useSettingsBrain.getState().read();
  expect(label()).toBe('…');
  await again;
  expect(label()).toBe('Codex CLI');
  expect(h.get).toHaveBeenCalledTimes(2);
});

it('only the latest read lands: a slow first answer never overwrites the retry, and none lands after the page is left', async () => {
  let first!: (value: unknown) => void;
  h.get.mockReturnValueOnce(new Promise((resolve) => { first = resolve; })).mockResolvedValueOnce({ choice: codex });
  const slow = useSettingsBrain.getState().read();
  await useSettingsBrain.getState().read();
  first({ choice: { cli: 'claude', model: null, effort: null } });
  await slow;
  expect(label()).toBe('Codex CLI');

  h.get.mockResolvedValueOnce({ choice: codex });
  const left = useSettingsBrain.getState().read();
  useSettingsBrain.getState().forget();
  await left;
  expect(useSettingsBrain.getState().state).toEqual({ status: 'reading' });
});

it('an answered read leaves no timer behind', async () => {
  h.get.mockResolvedValue({ choice: codex });
  await useSettingsBrain.getState().read();
  expect(vi.getTimerCount()).toBe(0);
});
