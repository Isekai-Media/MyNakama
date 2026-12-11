/** The places in More: the voice install at /settings/more/voice, the logs in About. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../../../voice/install/VoiceInstallPanel.tsx', () => ({ VoiceInstallPanel: function VoiceInstallPanel() { return null; } }));
vi.mock('../../../components/VoiceLibraryNotice.tsx', () => ({ VoiceLibraryNotice: function VoiceLibraryNotice() { return null; } }));
vi.mock('../../../components/VoiceTierPanel.tsx', () => ({ VoiceTierPanel: function VoiceTierPanel() { return null; } }));
vi.mock('./LogsActions.tsx', () => ({ LogsActions: function LogsActions() { return null; } }));
vi.mock('./BackgroundDaemon.tsx', () => ({ BackgroundDaemon: function BackgroundDaemon() { return null; } }));
vi.mock('../../../store/connection.ts', () => ({ useConnection: (pick: (s: any) => unknown) => pick({ health: { version: '0.1.0' } }) }));
vi.mock('../../../store/settings.ts', () => ({ useSettings: (pick: (s: any) => unknown) => pick({ snapshot: { settings: { host: '127.0.0.1', port: 3737, dataDir: 'C:/data' } }, save: vi.fn() }) }));
import { AboutPanel, VoicePanel } from './simplePanels.tsx';
import { VoiceInstallPanel } from '../../../voice/install/VoiceInstallPanel.tsx';
import { LogsActions } from './LogsActions.tsx';
import { SETTINGS_PANELS } from './registry.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

it('/settings/more/voice hosts the voice install, the first run panel itself', () => {
  expect(SETTINGS_PANELS.find((p) => p.id === 'voice')!.Panel).toBe(VoicePanel);
  const install = elements(VoicePanel()).find((n) => n.type === VoiceInstallPanel);
  expect(install).toBeDefined();
  expect(install!.props.compact).toBeFalsy(); // the full panel: size, progress, retry
});

it('About carries the logs actions', () => {
  expect(elements(AboutPanel()).some((n) => n.type === LogsActions)).toBe(true);
});
