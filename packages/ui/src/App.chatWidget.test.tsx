import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ effect: vi.fn(), startup: vi.fn() }));
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(), useEffect: mocks.effect,
}));
vi.mock('./lib/chatWidget.ts', () => ({ openChatWidgetAtStart: mocks.startup }));
// The CLI page's terminal needs a browser; this test only mounts App's startup effect.
vi.mock('./pages/PersonaCli.tsx', () => ({ PersonaCli: () => null }));
import { App } from './App.tsx';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.startup.mockResolvedValue(undefined);
});

it('calls the widget startup helper once from its mount effect', () => {
  App();
  expect(mocks.startup).not.toHaveBeenCalled();
  expect(mocks.effect).toHaveBeenCalledTimes(1);
  const [mount, dependencies] = mocks.effect.mock.calls[0]!;
  expect(dependencies).toEqual([]);
  mount();
  expect(mocks.startup).toHaveBeenCalledTimes(1);
});

it('reports startup rejection without an unhandled promise', async () => {
  const failure = new Error('daemon unavailable');
  mocks.startup.mockRejectedValueOnce(failure);
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    App();
    expect(mocks.effect).toHaveBeenCalledTimes(1);
    mocks.effect.mock.calls[0]![0]();
    await Promise.resolve();
    expect(warning).toHaveBeenCalledWith('Nakama Chat could not open at start', failure);
  } finally {
    warning.mockRestore();
  }
});
