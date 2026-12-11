/** The Personas tile highlights Open CLI while its Brain asks a question at start. */
import { expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ asking: undefined as unknown }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../store/runtime.ts', () => ({ useRuntime: () => undefined }));
vi.mock('../../store/warmup.ts', () => ({ useWarmup: () => undefined }));
vi.mock('../../voice/talkState.ts', () => ({ useTalk: () => ({}), useTalkOwner: () => false, startTalk: vi.fn(), stopTalk: vi.fn() }));
vi.mock('../../adapters/personas.ts', () => ({ personaCardView: () => ({}), personaMic: () => ({}) }));
vi.mock('../../voice/micRule.tsx', async original => ({ ...await original<typeof import('../../voice/micRule.tsx')>(), useMicInstallBlock: () => null }));
vi.mock('../../store/brainQuestions.ts', () => ({ useBrainQuestion: () => h.asking }));
import { PersonaTile } from './PersonaTile.tsx';

const tile = () => PersonaTile({ persona: { id: 'tovar' } as never, settingsBrain: {} as never, load: null, companion: 'dragon', turningOn: false, held: false, onPower: vi.fn(), onDelete: vi.fn() });

it('RED: Open CLI carries the question\'s own words while the Brain asks, and nothing without a question', () => {
  expect(tile().props.openCliAttention).toBeUndefined();
  h.asking = { personaId: 'tovar', cliId: 'tovar.conversation', question: { kind: 'folder', words: 'Claude is asking whether to trust a folder: C:\\notes.' } };
  expect(tile().props.openCliAttention).toBe('Claude is asking whether to trust a folder: C:\\notes.');
});
