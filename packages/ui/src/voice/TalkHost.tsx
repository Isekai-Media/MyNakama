import { useEffect } from 'react';
import { getClis, getAvatarSpeaking, postAvatarCommand, postConverse, postWarmCli } from '../api/avatar.ts';
import { getPersonaBrain, listPersonas } from '../api/personas.ts';
import { getSettings } from '../api/settings.ts';
import { createSttProvider } from '../avatar/speech/stt.ts';
import { useRuntime } from '../store/runtime.ts';
import { useConnection } from '../store/connection.ts';
import { TalkController, type TalkGate } from './talkController.ts';
import { bindTalk, subscribeLocalAuditions, subscribeSpeechActivity, useTalk } from './talkState.ts';
import { useListen } from './VoicePlayer.tsx';
import { publishMicStatus } from './micStatus.ts';
import { talkPersona } from './talkGate.ts';
import { subscribeVoiceControl } from '../api/voiceControl.ts';
import { postMicEvent } from './micLog.ts';
import { followMicWanted } from './micWanted.ts';
import { DEFAULT_SILENCE_MS } from '../components/conversationLoop.ts';

const POLL_MS = 1000;
const READ_TIMEOUT_MS = 5000;
/** No persisted mic flag. This mount, beside the routed page, owns its entire lifetime. */
export function TalkHost() {
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadlines = new Set<ReturnType<typeof setTimeout>>();
    const read = async <T,>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> => {
      const deadline = new AbortController();
      const timeout = setTimeout(() => deadline.abort(), READ_TIMEOUT_MS); deadlines.add(timeout);
      try { return await fn(AbortSignal.any([abort.signal, deadline.signal])); }
      finally { clearTimeout(timeout); deadlines.delete(timeout); }
    };
    const readGate = async (): Promise<TalkGate> => read(async signal => {
      const [{ clis }, personas] = await Promise.all([getClis(signal), listPersonas(signal)]);
      const main = talkPersona(clis, personas);
      if (!main) return { known: true, running: false, held: true };
      const brain = await getPersonaBrain(main.persona.id, signal);
      return { personaId: main.persona.id, known: typeof brain.held === 'boolean', running: main.state === 'running', held: brain.held !== false, detail: brain.detail };
    });
    const controller = new TalkController({
      stt: createSttProvider({ continuous: true }), readGate, converse: (text, trace) => (trace ? postConverse(text, undefined, trace) : postConverse(text)),
      speaking: () => read(getAvatarSpeaking),
      warm: () => { void postWarmCli('conversation'); void postAvatarCommand({ cmd: 'voiceWarm' }).catch(() => undefined); },
      silenceMs: async () => (await getSettings()).settings.conversation?.silenceMs ?? DEFAULT_SILENCE_MS,
      onChange: state => useTalk.setState(state),
      log: postMicEvent,
    });
    const unbind = bindTalk(controller);
    const auditions = subscribeLocalAuditions(state => controller.updateLocalAudition(state));
    const moduleVoice = subscribeVoiceControl(state => controller.updateVoice(state));
    const unpublish = publishMicStatus(useTalk, undefined, { start: () => controller.start(), stop: () => controller.stop() });
    // The daemon's mic bit (C7b): the tray's on and off reach this page, hidden or shown; the page reports its own.
    const unfollow = followMicWanted(useTalk, { start: () => controller.start(), stop: () => controller.stop() });
    // The player's state carries why it left; its 'disconnected' activity is the same loss without the word.
    const activity = subscribeSpeechActivity(event => { if (event !== 'disconnected') controller.speechActivity(); });
    const connection = useListen.subscribe(state => controller.activityConnection(state.connected, state.why));
    controller.activityConnection(useListen.getState().connected, useListen.getState().why);
    const runtime = useRuntime.subscribe(state => {
      const id = controller.current.gate.personaId;
      if (id && state.byId[id]?.state !== 'running') controller.updateGate({ ...controller.current.gate, running: false });
    });
    const daemon = useConnection.subscribe(state => {
      if (state.daemon !== 'connected') controller.updateGate({ ...controller.current.gate, known: false });
    });
    const poll = async () => {
      try { const gate = await readGate(); if (!abort.signal.aborted) controller.updateGate(gate); }
      catch { if (!abort.signal.aborted) controller.updateGate({ known: false, running: false, held: true }); }
      if (!abort.signal.aborted) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => {
      abort.abort(); clearTimeout(timer); deadlines.forEach(clearTimeout);
      activity(); connection(); runtime(); daemon(); moduleVoice(); auditions(); controller.dispose(); unfollow(); unpublish(); unbind();
    };
  }, []);
  return null;
}
