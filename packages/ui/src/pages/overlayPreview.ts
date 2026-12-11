/**
 * The overlay page as the Companion Studio's OBS preview (`?preview=1`): the same page and the same bounds as the
 * OBS source, but muted (OBS is the sound; the preview never doubles it) and listening to the studio that holds
 * it, through window messages (lib/previewBridge.ts). It acts only through the stage's local hooks, which never
 * reach the daemon or the live source.
 *
 * The hooks are the renderer's (`useAvatarStage`, behind `?preview=1`): `playClip`, `setPreviewHour`, `showcase`,
 * `onReadout`, `goToSpot` (C7: it answers in its own `preview spot` log line) and `flyTo` (a world x, a height and an optional world z for depth; its own `preview fly` line), and `cameraMove` /
 * `cameraReset` (the studio's orbit, pan and dolly, and the way back to the overlay's true frame; session only), and
 * `onReaction` (each stream-event reaction the stage plays, its event and the variant drawn, for the studio's test buttons), and
 * `onLoadProgress` (contract L1: the model, the animations and the stage as they load, for the studio's loading overlay), and
 * `onEngineState` (contract R1: what the engine is doing, for the readout line under the canvas), and `setStageShadow`
 * (the studio's environment strip switches this world's stage shadow live), and `setFacecamRect` (the
 * frame the streamer drags over the preview moves the face-cam box and its perch live). A hook a build lacks is reported as `can.<x> = false`, and the studio keeps that control off.
 */
import { useEffect } from 'react';
import { PREVIEW_CHANNEL, readToPreview, type FromPreview, type PreviewCanvas, type PreviewRect, type PreviewCameraMove, type PreviewCan, type PreviewEngineState, type PreviewLoadReport, type PreviewReaction, type PreviewReadout, type PreviewSettle, type PreviewVoice, type ToPreview } from '../lib/previewBridge.ts';

const MAX_PENDING_AUDITIONS = 8;

export interface PreviewStage {
  setBroadcastAudio?: (on: boolean) => void;
  previewSay?: (text: string, opts?: PreviewVoice) => void | Promise<void>;
  playClip?: (name: string) => unknown;
  setPreviewHour?: (hour: number | null) => void;
  showcase?: (on: boolean) => unknown;
  onReadout?: (cb: (r: PreviewReadout) => void) => () => void;
  goToSpot?: (spot: string, settle?: PreviewSettle) => void;
  flyTo?: (x: number, height: number, z?: number) => void;
  cameraMove?: (move: PreviewCameraMove) => void;
  cameraReset?: () => void;
  /** Each stream-event reaction the stage plays (the engine's report); returns the stop. */
  onReaction?: (cb: (r: PreviewReaction) => void) => () => void;
  /** Each load report while the stage loads (contract L1; the latest per stage replayed to a new subscriber); returns the stop. */
  onLoadProgress?: (cb: (r: PreviewLoadReport) => void) => () => void;
  /** What the engine is doing (contract R1: on change, at most 4 a second; the last state replayed to a new subscriber); returns the stop. */
  onEngineState?: (cb: (s: PreviewEngineState) => void) => () => void;
  /** The stage shadow on or off (the engine's `AvatarRenderer.setStageShadow`, through the stage hook). */
  setStageShadow?: (on: boolean) => void;
  /** The face-cam frame in canvas pixels, null for the world default (the engine's `AvatarRenderer.setFacecamRect`). */
  setFacecamRect?: (rect: PreviewRect | null, canvasPx: PreviewCanvas) => void;
  /** Rest the renderer (draw nothing) or wake it: the studio rests its preview while OBS holds the source. */
  setDormant?: (dormant: boolean) => void;
}

export function previewCan(stage: PreviewStage): PreviewCan {
  return {
    play: typeof stage.playClip === 'function',
    hour: typeof stage.setPreviewHour === 'function',
    say: typeof stage.previewSay === 'function',
    showcase: typeof stage.showcase === 'function' && typeof stage.onReadout === 'function',
    spot: typeof stage.goToSpot === 'function',
    fly: typeof stage.flyTo === 'function',
    camera: typeof stage.cameraMove === 'function' && typeof stage.cameraReset === 'function',
    load: typeof stage.onLoadProgress === 'function',
    state: typeof stage.onEngineState === 'function',
    shadow: typeof stage.setStageShadow === 'function',
    facecam: typeof stage.setFacecamRect === 'function',
  };
}

export function actOnPreview(stage: PreviewStage, msg: ToPreview): void {
  if (msg.op === 'play') stage.playClip?.(msg.clip);
  else if (msg.op === 'hour') stage.setPreviewHour?.(msg.hour);
  // Speech is admitted only by the tracked request handler below, never a legacy say.
  else if (msg.op === 'showcase') stage.showcase?.(msg.on);
  else if (msg.op === 'spot') stage.goToSpot?.(msg.spot, msg.settle);
  else if (msg.op === 'fly') {
    if (msg.z === undefined) stage.flyTo?.(msg.x, msg.height);
    else stage.flyTo?.(msg.x, msg.height, msg.z);
  } else if (msg.op === 'camera') {
    const move: PreviewCameraMove = {};
    if (msg.orbit) move.orbit = msg.orbit;
    if (msg.pan) move.pan = msg.pan;
    if (msg.dolly !== undefined) move.dolly = msg.dolly;
    stage.cameraMove?.(move);
  } else if (msg.op === 'cameraReset') stage.cameraReset?.();
  else if (msg.op === 'shadow') stage.setStageShadow?.(msg.on);
  else if (msg.op === 'facecamRect') stage.setFacecamRect?.(msg.rect, msg.canvasPx);
  else if (msg.op === 'dormant') stage.setDormant?.(msg.on);
  else if (msg.op === 'broadcastAudio') stage.setBroadcastAudio?.(msg.on);
}

/** Each showcase readout goes to the studio as a `readout` message; returns the stop. */
export function forwardReadouts(stage: PreviewStage, post: (msg: FromPreview) => void): () => void {
  return stage.onReadout?.((r) => post({ channel: PREVIEW_CHANNEL, op: 'readout', running: r.running, fps: r.fps, behavioursPerMinute: r.behavioursPerMinute, workMsPerSecond: r.workMsPerSecond })) ?? (() => undefined);
}

/** Each reaction the stage plays goes to the studio as a `reaction` message (the event and the variant); returns the stop. */
export function forwardReactions(stage: PreviewStage, post: (msg: FromPreview) => void): () => void {
  return stage.onReaction?.((r) => post({ channel: PREVIEW_CHANNEL, op: 'reaction', event: r.event, variant: r.variant })) ?? (() => undefined);
}

/** Each load report goes to the studio as a `load` message (the stage, its state, its counts, a reason); returns the stop. */
export function forwardLoad(stage: PreviewStage, post: (msg: FromPreview) => void): () => void {
  return stage.onLoadProgress?.((r) => post({ channel: PREVIEW_CHANNEL, op: 'load', ...r })) ?? (() => undefined);
}

/** Each engine state goes to the studio as a `state` message (R1's fields, which the studio reads field by field); returns the stop. */
export function forwardEngineState(stage: PreviewStage, post: (msg: FromPreview) => void): () => void {
  return stage.onEngineState?.((s) => post({ channel: PREVIEW_CHANNEL, op: 'state', ...s })) ?? (() => undefined);
}

/** While `on`: mute the preview's broadcast audio until the studio says otherwise (`broadcastAudio`: it speaks while no
 *  OBS page is connected), act on the parent's messages, and tell it what this stage can do. */
export function useOverlayPreview(stage: PreviewStage, on: boolean): void {
  const { setBroadcastAudio, previewSay, playClip, setPreviewHour, showcase, onReadout, goToSpot, flyTo, cameraMove, cameraReset, onReaction, onLoadProgress, onEngineState, setStageShadow, setFacecamRect, setDormant } = stage;
  useEffect(() => {
    if (!on || typeof window === 'undefined' || window.parent === window) return;
    const local: PreviewStage = { setBroadcastAudio, previewSay, playClip, setPreviewHour, showcase, onReadout, goToSpot, flyTo, cameraMove, cameraReset, onReaction, onLoadProgress, onEngineState, setStageShadow, setFacecamRect, setDormant };
    const auditionSession = crypto.randomUUID();
    let lastRequest = 0, pending = 0, parentOrigin: string | undefined;
    // Muted until the studio answers, so an OBS source that connected first never hears the reply twice.
    local.setBroadcastAudio?.(false);
    const ready = (): void => {
      const answer: FromPreview = { channel: PREVIEW_CHANNEL, op: 'ready', can: previewCan(local), ...(previewSay ? { auditionSession } : {}) };
      // Capabilities and an opaque session id only; the studio's origin varies by app host.
      window.parent.postMessage(answer, '*');
    };
    const onMessage = (e: MessageEvent): void => {
      if (e.source !== window.parent) return;
      const msg = readToPreview(e.data);
      if (!msg) return;
      if (msg.op === 'hello') { parentOrigin = e.origin; ready(); }
      else if (msg.op === 'audition') {
        if (parentOrigin === undefined || e.origin !== parentOrigin || msg.session !== auditionSession || msg.request <= lastRequest) return;
        lastRequest = msg.request;
        const post = (outcome: 'settled' | 'uncertain') => window.parent.postMessage({ channel: PREVIEW_CHANNEL, op: 'auditionSettled', session: auditionSession, request: msg.request, outcome } satisfies FromPreview, e.origin);
        if (!previewSay || pending >= MAX_PENDING_AUDITIONS) { post('settled'); return; }
        pending++;
        try {
          const playback = previewSay(msg.text, msg.voice);
          if (!playback || typeof playback.then !== 'function') { pending--; post('uncertain'); return; }
          void playback.then(() => post('settled'), () => post('settled')).finally(() => { pending--; }).catch(() => undefined);
        } catch { pending--; post('uncertain'); }
      }
      else actOnPreview(local, msg);
    };
    window.addEventListener('message', onMessage);
    // Only the readout's four numbers travel back (the same as `ready`: the studio's origin is not known here).
    const stopReadouts = forwardReadouts(local, (msg) => window.parent.postMessage(msg, '*'));
    // A reaction carries only an event id and a clip name (the same rule: plain data the studio reads field by field).
    const stopReactions = forwardReactions(local, (msg) => window.parent.postMessage(msg, '*'));
    // Load reports carry a stage, counts and a short reason (the studio shortens and redacts it before showing it).
    const stopLoad = forwardLoad(local, (msg) => window.parent.postMessage(msg, '*'));
    // The engine state carries names, seconds and counts only (the studio reads it field by field).
    const stopState = forwardEngineState(local, (msg) => window.parent.postMessage(msg, '*'));
    ready();
    return () => { window.removeEventListener('message', onMessage); stopReadouts(); stopReactions(); stopLoad(); stopState(); };
  }, [on, setBroadcastAudio, previewSay, playClip, setPreviewHour, showcase, onReadout, goToSpot, flyTo, cameraMove, cameraReset, onReaction, onLoadProgress, onEngineState, setStageShadow, setFacecamRect, setDormant]);
}
