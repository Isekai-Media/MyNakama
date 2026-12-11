import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../../lib/daemon.ts';
import { popOutSize } from '../../lib/studioLayout.ts';
import type { Pixels } from '../../lib/streamerSetup.ts';

/** The popped-out preview's page (outside the app frame): the same overlay link and stage as the studio's preview. */
const STAGE_PREVIEW_ROUTE = '/companions/preview';
const BROWSER_WINDOW_NAME = 'nakama-stage-preview';

/** Opens the OBS preview in its own window at the stage's aspect: the shell's window in the app, a popup in a browser. */
export async function popOutPreview(stage: Pixels): Promise<void> {
  const { width, height } = popOutSize(stage);
  if (isTauri()) {
    await invoke('open_stage_preview', { width, height });
    return;
  }
  if (window.open(STAGE_PREVIEW_ROUTE, BROWSER_WINDOW_NAME, `popup,width=${width},height=${height}`) === null) throw new Error('Preview popup was blocked.');
}
