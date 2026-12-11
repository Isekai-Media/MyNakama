/** The Arrive card (design § 11): the daemon's words only; "Got it", closing the window, or going where it points
 *  dismisses it, and "Got it" hides the window to the tray. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { ArrivalCard } from '@nakama/contracts/onboarding';

const h = vi.hoisted(() => ({
  card: null as unknown,
  path: '/',
  effects: [] as Array<() => unknown>,
  refs: [] as Array<{ current: unknown }>,
  ref: 0,
  arrived: vi.fn(async () => {}),
  navigate: vi.fn(),
  hide: vi.fn(async () => true),
  close: null as null | (() => void),
}));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
  useRef: (initial: unknown) => (h.refs[h.ref++] ??= { current: initial }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => h.navigate, useLocation: () => ({ pathname: h.path }) }));
vi.mock('../store/onboarding.ts', () => ({
  useOnboarding: (pick: (s: unknown) => unknown) => pick({ arrival: h.card, arrived: h.arrived }),
}));
vi.mock('./arriveWindow.ts', () => ({
  hideMainWindow: h.hide,
  onMainWindowClose: async (dismiss: () => void) => { h.close = dismiss; return () => {}; },
}));
vi.mock('../components/BrainQuestionNotice.tsx', () => ({ BrainQuestionNotice: function BrainQuestionNotice() { return null; } }));
vi.mock('../pages/personas/wizard/stepFields.tsx', () => ({ BRAIN_SETTINGS_PATH: '/settings/more/brain' }));
import { ArriveStep, arrivalLines } from './ArriveStep.tsx';
import { BrainQuestionNotice } from '../components/BrainQuestionNotice.tsx';
import { Btn, Card } from '@nakama/kit';

const CARD: ArrivalCard = { companionName: null, talk: 'type', wakePhrase: null, brain: 'ready', tray: true };

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
function render(card: ArrivalCard) { h.card = card; h.effects = []; h.ref = 0; return elements(ArriveStep()); }
const button = (tree: ReactElement<any>[], label: string) => tree.find((n) => n.type === Btn && text(n) === label);
const allWords = (tree: ReactElement<any>[]) => tree.map((n) => [text(n), n.props?.title, n.props?.subtitle].filter(Boolean).join(' ')).join(' ');

beforeEach(() => {
  h.refs = []; h.path = '/'; h.close = null;
  h.arrived.mockClear(); h.navigate.mockReset(); h.hide.mockClear();
});

describe('arrivalLines', () => {
  it('no name: "your companion"; type mode; a tray', () => {
    expect(arrivalLines(CARD)).toEqual({
      lead: 'Your companion is on your desktop now.',
      talk: 'Type to it here, in the Nakama window.',
      brain: null,
      window: 'You can close this window. Nakama stays in the tray, by the clock.',
    });
  });
  it('a name and wake mode: the wake line; no tray: closing quits', () => {
    const lines = arrivalLines({ companionName: 'Ember', talk: 'wake', wakePhrase: 'hey Ember', brain: 'none', tray: false });
    expect(lines.lead).toBe('Ember is on your desktop now.');
    expect(lines.talk).toBe('Say "hey Ember" and it listens.');
    expect(lines.brain).toBe("Ember has no brain yet, so it can't talk.");
    expect(lines.window).toBe('Closing this window quits Nakama.');
  });
  it('the mic refused (talk is type): no wake line, ever', () => {
    expect(arrivalLines({ ...CARD, talk: 'type', wakePhrase: 'hey Ember' }).talk).toBe('Type to it here, in the Nakama window.');
  });
  it('asking: the brain line only; the notice owns the words', () => {
    expect(arrivalLines({ ...CARD, brain: 'asking' }).brain).toBe('Its brain is waiting on a question.');
  });
});

describe('ArriveStep', () => {
  it('"Got it" records the arrival, opens the Overview and hides the window', async () => {
    const tree = render(CARD);
    expect(allWords(tree)).toContain('Your companion is on your desktop now.');
    expect(allWords(tree)).toContain('Type to it here, in the Nakama window.');
    expect(allWords(tree)).not.toMatch(/start with Windows/i);
    await tree.find((n) => n.type === Card)!.props.actions.props.onClick();
    await vi.waitFor(() => expect(h.hide).toHaveBeenCalledTimes(1));
    expect(h.arrived).toHaveBeenCalledTimes(1);
    expect(h.navigate).toHaveBeenCalledWith('/');
  });

  it('no brain yet: "Add one" opens Settings › Brain, and the card steps aside', () => {
    const tree = render({ ...CARD, brain: 'none' });
    button(tree, 'Add one')!.props.onClick();
    expect(h.navigate).toHaveBeenCalledWith('/settings/more/brain');
    h.path = '/settings/more/brain';
    render({ ...CARD, brain: 'none' });
    h.effects.forEach((e) => e());
    expect(h.arrived).toHaveBeenCalled();
  });

  it('asking: the app\'s Brain-question notice sits on the card', () => {
    expect(render({ ...CARD, brain: 'asking' }).some((n) => n.type === BrainQuestionNotice)).toBe(true);
    expect(render(CARD).some((n) => n.type === BrainQuestionNotice)).toBe(false);
  });

  it('closing the window on the card dismisses it', async () => {
    render(CARD);
    h.effects.forEach((e) => e());
    await vi.waitFor(() => expect(h.close).not.toBeNull());
    expect(h.arrived).not.toHaveBeenCalled();
    h.close!();
    expect(h.arrived).toHaveBeenCalledTimes(1);
  });
});
