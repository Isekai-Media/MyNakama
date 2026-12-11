import { useEffect } from 'react';
import { create } from 'zustand';
import { PocketVoiceProvider } from '../avatar/speech/voice.ts';
import { daemonWsUrl } from '../lib/daemon.ts';
import { ListenPlayer, type PlayerState } from './player.ts';
import { PlaybackReadiness, prepareAudio } from './audioReadiness.ts';
import { reportSpeechActivity } from './talkState.ts';

export const useListen = create<PlayerState>(() => ({ connected: false, error: null }));

/** Layout owns this mount, so changing pages or hiding the native window never tears down speech. */
export function VoicePlayer() {
  useEffect(() => {
    const monitor = new PlaybackReadiness(() => player.fail('Audio is suspended', 'suspended'));
    const player = new ListenPlayer({
      voice: new PocketVoiceProvider({ envelope: monitor }), prepare: prepareAudio,
      socket: () => new WebSocket(daemonWsUrl('/avatar?source=listen')),
      onState: state => useListen.setState({ ...state, rendererId: state.rendererId, why: state.why }),
      onActivity: reportSpeechActivity,
    });
    void player.start();
    return () => { monitor.dispose(); player.dispose(); };
  }, []);
  return null;
}
