import type { AvatarState } from '../../api/avatar.ts';
import { useTalk } from '../../voice/talkState.ts';
import { listenLive } from '../../voice/listenState.ts';
import { liveConnections, type LiveConnections } from './liveConnections.ts';

/** The one connection state for a polled renderer list: the list's sockets, judged with the talk store's word on
 *  whether the persona is listening. Both studios build theirs here, so every count and every dot follow one rule. */
export function useLiveConnections(renderers: AvatarState['renderers']): LiveConnections {
  const listening = useTalk(listenLive);
  return liveConnections(renderers, listening);
}
