import type { SettingsTopic } from './topics.ts';
import { StreamerOverlay } from './StreamerOverlay.tsx';
import { ObsScenes } from './ObsScenes.tsx';
import { ChatProof } from './ChatProof.tsx';
import { StreamerConnections } from './StreamerConnections.tsx';
import { ObsCheck } from '../../onboarding/streamer/ObsCheck.tsx';

/** The Streamer tab's main topics for a set-up streamer, each opening in place. Its own file so
 *  the streamer code stays in the Streamer tab's lazy chunk (App.tsx), out of General's. */
export const STREAMER_TOPICS: readonly SettingsTopic[] = [
  { id: 'overlay', icon: 'link', title: 'Overlay', sentence: 'The link OBS shows your companion from, its stage and its frame rate.', parts: [{ id: 'overlay', title: 'Overlay link', Part: StreamerOverlay }] },
  {
    id: 'obs', icon: 'video', title: 'OBS', sentence: 'Whether Nakama can see OBS, and how your companion behaves in each scene.',
    parts: [{ id: 'check', title: 'OBS connection', Part: ObsCheck }, { id: 'scenes', title: 'By scene', Part: ObsScenes }],
  },
  {
    id: 'chat', icon: 'chat', title: 'Chat', sentence: 'Connect the chat and alerts your companion can follow.',
    parts: [{ id: 'proof', title: 'Chat check', Part: ChatProof }, { id: 'connections', title: 'Streamer.bot', Part: StreamerConnections }],
  },
];
