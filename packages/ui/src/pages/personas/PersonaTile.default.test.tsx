/** Each persona card says "Open chat" (the app's one OPEN_CHAT_LABEL) and still opens its CLI page; the
 *  default persona carries the Default badge and every other one offers Make default. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const h = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('react-router-dom', () => ({ useNavigate: () => h.navigate }));
vi.mock('../../store/runtime.ts', () => ({ useRuntime: () => undefined }));
vi.mock('../../store/warmup.ts', () => ({ useWarmup: () => undefined }));
vi.mock('../../voice/talkState.ts', () => ({ useTalk: () => ({}), useTalkOwner: () => false, startTalk: vi.fn(), stopTalk: vi.fn() }));
vi.mock('../../adapters/personas.ts', () => ({ personaCardView: () => ({}), personaMic: () => ({}) }));
vi.mock('../../voice/micRule.tsx', async original => ({ ...await original<typeof import('../../voice/micRule.tsx')>(), useMicInstallBlock: () => null }));
vi.mock('../../store/brainQuestions.ts', () => ({ useBrainQuestion: () => undefined }));
import { Btn, PersonaCard, StatusPill } from '@nakama/kit';
import { OPEN_CHAT_LABEL } from '../../components/OpenChatButton.tsx';
import { DEFAULT_BADGE, DefaultMark, MAKE_DEFAULT, PersonaTile } from './PersonaTile.tsx';

type TileProps = Parameters<typeof PersonaTile>[0];
const tile = (extra: Partial<TileProps> = {}) => PersonaTile({
  persona: { id: 'tovar', name: 'tovar', displayName: 'Tovar' } as never, settingsBrain: {} as never, load: null, companion: 'dragon',
  turningOn: false, held: false, onPower: vi.fn(), onDelete: vi.fn(), ...extra,
}) as ReactElement<any>;
const mark = (t: ReactElement<any>) => DefaultMark((t.props.marker as ReactElement<any>).props) as ReactElement<any> | null;

it('the persona card says Open chat, from the one label, and it still opens the persona\'s CLI page', () => {
  expect(OPEN_CHAT_LABEL).toBe('Open chat');
  const t = tile();
  expect(t.type).toBe(PersonaCard);
  expect(t.props.openCliLabel).toBe(OPEN_CHAT_LABEL);
  t.props.onOpenCli('tovar');
  expect(h.navigate).toHaveBeenCalledWith('/personas/tovar/cli');
});

it('the kit card shows the label it is handed on that button, and keeps Open CLI where no label is handed', () => {
  const facts = { id: 'x', displayName: 'X', cli: { command: 'claude' }, cooldowns: { perPersonaSeconds: 0 }, filters: { respondToMentions: [] } };
  const base = { persona: facts, companion: 'dragon', state: 'stopped' as const, seats: [], voice: 'off' as never, micOn: false };
  expect(renderToStaticMarkup(<PersonaCard {...base} openCliLabel={OPEN_CHAT_LABEL} />)).toContain('>Open chat</button>');
  expect(renderToStaticMarkup(<PersonaCard {...base} openCliLabel={OPEN_CHAT_LABEL} />)).not.toContain('Open CLI');
  expect(renderToStaticMarkup(<PersonaCard {...base} />)).toContain('>Open CLI</button>');
  expect(renderToStaticMarkup(<PersonaCard {...base} marker={<span data-mark="">m</span>} />)).toContain('data-mark');
});

it('the default persona carries the Default badge, with no Make default', () => {
  const m = mark(tile({ isDefault: true, onMakeDefault: vi.fn() }))!;
  expect(m.type).toBe('span');
  expect(m.props['data-default-badge']).toBe('');
  expect(m.props.children.type).toBe(StatusPill);
  expect(m.props.children.props.label).toBe(DEFAULT_BADGE);
});

it('every other persona offers Make default, which names that persona; while one is on its way it takes no press', () => {
  const make = vi.fn();
  const m = mark(tile({ isDefault: false, onMakeDefault: make }))!;
  expect(m.type).toBe(Btn);
  expect(m.props.children).toBe(MAKE_DEFAULT);
  expect(m.props['aria-label']).toBe('Make default: Tovar');
  m.props.onClick();
  expect(make).toHaveBeenCalledWith('tovar');
  const held = mark(tile({ isDefault: false, onMakeDefault: make, defaultHeld: true }))!;
  expect(held.props.disabled).toBe(true);
  expect(held.props.onClick).toBeUndefined();
});

it('while the default is not known, a card shows neither the badge nor Make default', () => {
  expect(mark(tile())).toBeNull();
});
