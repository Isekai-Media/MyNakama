/** Overnight G2: each persona's mic obeys the one mic rule. Without the voice engine it cannot be turned on and its
 *  hint says why; the Personas page shows Install voice engine once, above the cards. Installed, it is as before. */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ block: null as null | { action: string; reason: string; to: string }, mic: {} as Record<string, unknown> }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../../store/runtime.ts', () => ({ useRuntime: () => undefined }));
vi.mock('../../store/warmup.ts', () => ({ useWarmup: () => undefined }));
vi.mock('../../voice/talkState.ts', () => ({ useTalk: () => ({}), useTalkOwner: () => true, startTalk: vi.fn(), stopTalk: vi.fn() }));
vi.mock('../../adapters/personas.ts', () => ({ personaCardView: () => ({}), personaMic: () => h.mic }));
vi.mock('../../store/brainQuestions.ts', () => ({ useBrainQuestion: () => undefined }));
vi.mock('../../voice/micRule.tsx', async original => ({ ...await original<typeof import('../../voice/micRule.tsx')>(), useMicInstallBlock: () => h.block }));
import type { ReactElement } from 'react';
import { VOICE_NOT_INSTALLED_REASON } from '@nakama/contracts/voice';
import { MIC_INSTALL_BLOCK } from '../../voice/micRule.tsx';
import { PersonaTile } from './PersonaTile.tsx';

const tile = () => PersonaTile({
  persona: { id: 'tovar', name: 'tovar', displayName: 'Tovar' } as never, settingsBrain: {} as never, load: null, companion: 'dragon',
  turningOn: false, held: false, onPower: vi.fn(), onDelete: vi.fn(),
}) as ReactElement<any>;
beforeEach(() => { h.block = null; h.mic = { micOn: false, micDisabled: false, micHint: 'Talk to your companion' }; });

it('without the voice engine a persona\'s mic cannot be turned on and its hint says why', () => {
  h.block = MIC_INSTALL_BLOCK;
  expect(tile().props).toMatchObject({ micOn: false, micDisabled: true, micHint: VOICE_NOT_INSTALLED_REASON });
});

it('a mic that is already on can still be turned off', () => {
  h.block = MIC_INSTALL_BLOCK;
  h.mic = { micOn: true, micDisabled: false, micHint: 'Turn the mic off' };
  expect(tile().props).toMatchObject({ micOn: true, micDisabled: false, micHint: 'Turn the mic off' });
});

it('with the voice engine installed the mic is exactly what it was', () => {
  expect(tile().props).toMatchObject({ micOn: false, micDisabled: false, micHint: 'Talk to your companion' });
});
