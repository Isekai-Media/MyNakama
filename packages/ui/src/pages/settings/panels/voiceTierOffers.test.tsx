import type { ReactElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const offers = vi.hoisted(() => ({ shown: false }));
vi.mock('../../../lib/tierOffers.ts', () => ({ get TIER_OFFERS_SHOWN() { return offers.shown; } }));
vi.mock('../../../voice/install/VoiceInstallPanel.tsx', () => ({ VoiceInstallPanel: function VoiceInstallPanel() { return null; } }));
vi.mock('../../../components/VoiceLibraryNotice.tsx', () => ({ VoiceLibraryNotice: function VoiceLibraryNotice() { return null; } }));
vi.mock('../../../components/VoiceTierPanel.tsx', () => ({ VoiceTierPanel: function VoiceTierPanel() { return null; } }));
import { VoicePanel } from './simplePanels.tsx';
import { VoiceTierPanel } from '../../../components/VoiceTierPanel.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const tierPicker = () => elements(VoicePanel()).some((n) => n.type === VoiceTierPanel);

afterEach(() => { offers.shown = false; });

it('Settings › Voice offers no tier picker and no Pro trial while tier offers are off, and they ship off', async () => {
  const shipped = await vi.importActual<typeof import('../../../lib/tierOffers.ts')>('../../../lib/tierOffers.ts');
  expect(shipped.TIER_OFFERS_SHOWN).toBe(false);
  expect(tierPicker()).toBe(false);
});

it('the one switch brings the tier picker back, unchanged', () => {
  offers.shown = true;
  expect(tierPicker()).toBe(true);
});
