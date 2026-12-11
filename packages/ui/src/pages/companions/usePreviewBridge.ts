import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NOTHING, PREVIEW_CHANNEL, readFromPreview, type PreviewOp, type PreviewCanvas, type PreviewRect, type PreviewCameraMove, type PreviewCan, type PreviewEngineState, type PreviewLoadReport, type PreviewLoadStage, type PreviewReadout, type PreviewVoice, type ToPreview } from '../../lib/previewBridge.ts';
import type { ReportedReaction } from '../../lib/companionBehaviour.ts';
import { AUDITION_SETTLEMENT_TIMEOUT_MS, AuditionUncertainError, MAX_LOCAL_AUDITIONS } from '../../voice/talkState.ts';

/** Request ownership survives overlapping auditions; transport loss never means audio completion. */
export class PreviewAuditions {
  private session: string | null = null;
  private sequence = 0;
  private readonly pending = new Map<number, { resolve(): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  constructor(private readonly post: (msg: ToPreview) => void) {}
  ready(session: string | undefined): void {
    if (this.session !== (session ?? null)) this.disconnect();
    this.session = session ?? null;
  }
  say(text: string, voice: PreviewVoice): Promise<void> {
    if (!this.session || !text.trim()) return Promise.reject(new Error('Voice preview unavailable'));
    if (this.pending.size >= MAX_LOCAL_AUDITIONS || this.sequence >= Number.MAX_SAFE_INTEGER) return Promise.reject(new Error('Wait for the voice previews to finish'));
    const request = ++this.sequence, session = this.session;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.disconnect(), AUDITION_SETTLEMENT_TIMEOUT_MS);
      this.pending.set(request, { resolve, reject, timer });
      try { this.post({ channel: PREVIEW_CHANNEL, op: 'audition', session, request, text, voice }); }
      catch { this.disconnect(); }
    });
  }
  settled(session: string, request: number, outcome: 'settled' | 'uncertain'): void {
    if (session !== this.session) return;
    const pending = this.pending.get(request); if (!pending) return;
    clearTimeout(pending.timer); this.pending.delete(request);
    if (outcome === 'settled') pending.resolve(); else pending.reject(new AuditionUncertainError());
  }
  disconnect(): void {
    this.session = null;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new AuditionUncertainError()); }
    this.pending.clear();
  }
}


export interface PreviewBridge {
  frame: React.RefObject<HTMLIFrameElement | null>;
  /** What the preview's engine can do (all false until it says so). */
  can: PreviewCan;
  onLoad: () => void;
  play: (clip: string) => void;
  hour: (hour: number | null) => void;
  say: (text: string, voice?: PreviewVoice) => Promise<void>;
  /** Turn the preview's Showcase on or off. */
  showcase: (on: boolean) => void;
  /** Move the preview's camera (the session's only; `can.camera` says the engine takes it). */
  camera: (move: PreviewCameraMove) => void;
  /** Put the preview's camera back on the overlay's true frame. */
  resetCamera: () => void;
  /** Switch the preview's stage shadow (`can.shadow` says the engine takes it); the saved setting is the studio's. */
  shadow: (on: boolean) => void;
  /** Move the preview's face-cam box (`can.facecam`): canvas pixels on `canvasPx`, null for the world default. */
  facecam: (rect: PreviewRect | null, canvasPx: PreviewCanvas) => void;
  /** Rest the preview (no render loop) or wake it: one dragon source while OBS holds the source. */
  dormant: (on: boolean) => void;
  /** Speak broadcast replies aloud (true) or visual-only: the spoken reply plays once (studioControl.ts `previewSpeaks`). */
  broadcastAudio: (on: boolean) => void;
  /** The latest readout (null until the first; `running` false once it stopped). */
  readout: PreviewReadout | null;
  /** The latest stream-event reaction the preview's stage reported, numbered in arrival order (null until the first). */
  reaction: ReportedReaction | null;
  /** The preview page answered `ready` (since its last load). */
  ready: boolean;
  /** The latest load report per stage (contract L1), since the preview's last load. */
  loads: Partial<Record<PreviewLoadStage, PreviewLoadReport>>;
  /** What the engine is doing (contract R1), the latest report since the preview's last load; null until the first. */
  state: PreviewEngineState | null;
  /** The load (`attempt`) that `ready`, `loads` and the rest belong to. They are cleared in an effect, so for the one
   *  render that first carries a new attempt they are still the page before the reload's (companionSwitch.ts `freshPreview`). */
  attempt: number;
}

/** The studio's side of the preview bridge (lib/previewBridge.ts): messages go only to the preview's own origin,
 *  and only that frame's answers are read. */
export function usePreviewBridge(src: string | null, attempt = 0): PreviewBridge {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [can, setCan] = useState<PreviewCan>(NOTHING);
  const [readout, setReadout] = useState<PreviewReadout | null>(null);
  const [reaction, setReaction] = useState<ReportedReaction | null>(null);
  const [ready, setReady] = useState(false);
  const [loads, setLoads] = useState<Partial<Record<PreviewLoadStage, PreviewLoadReport>>>({});
  const [state, setState] = useState<PreviewEngineState | null>(null);
  const [clearedFor, setClearedFor] = useState(attempt);
  const origin = useMemo(() => {
    try {
      return src ? new URL(src).origin : null;
    } catch {
      return null;
    }
  }, [src]);
  const auditions = useMemo(() => new PreviewAuditions(msg => {
    const target = frame.current?.contentWindow;
    if (!origin || !target) throw new Error('Preview frame unavailable');
    target.postMessage(msg, origin);
  }), [origin, src, attempt]);

  useEffect(() => {
    setCan(NOTHING);
    setReadout(null);
    setReaction(null);
    setReady(false);
    setLoads({});
    setState(null);
    setClearedFor(attempt);
    if (!origin) return;
    const onMessage = (e: MessageEvent): void => {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow) return;
      const msg = readFromPreview(e.data);
      if (!msg) return;
      if (msg.op === 'ready') {
        auditions.ready(msg.can.say ? msg.auditionSession : undefined);
        setCan({ ...msg.can, say: msg.can.say && !!msg.auditionSession });
        setReady(true);
      } else if (msg.op === 'auditionSettled') {
        auditions.settled(msg.session, msg.request, msg.outcome);
      } else if (msg.op === 'load') {
        const { channel: _channel, op: _op, ...report } = msg;
        setLoads((prev) => ({ ...prev, [report.stage]: report }));
      } else if (msg.op === 'state') {
        const { channel: _channel, op: _op, ...engine } = msg;
        setState(engine);
      } else if (msg.op === 'reaction') setReaction((prev) => ({ event: msg.event, variant: msg.variant, seq: (prev?.seq ?? 0) + 1 }));
      else setReadout({ running: msg.running, fps: msg.fps, behavioursPerMinute: msg.behavioursPerMinute, workMsPerSecond: msg.workMsPerSecond });
    };
    window.addEventListener('message', onMessage);
    return () => { window.removeEventListener('message', onMessage); auditions.disconnect(); };
  }, [origin, src, attempt, auditions]);

  const send = useCallback(
    (msg: PreviewOp) => {
      if (origin) frame.current?.contentWindow?.postMessage({ channel: PREVIEW_CHANNEL, ...msg }, origin);
    },
    [origin],
  );

  return {
    frame,
    can,
    onLoad: useCallback(() => { auditions.disconnect(); setCan(NOTHING); send({ op: 'hello' }); }, [send, auditions]),
    play: useCallback((clip: string) => send({ op: 'play', clip }), [send]),
    hour: useCallback((hour: number | null) => send({ op: 'hour', hour }), [send]),
    say: useCallback((text: string, voice: PreviewVoice = {}) => auditions.say(text, voice), [auditions]),
    showcase: useCallback((on: boolean) => send({ op: 'showcase', on }), [send]),
    camera: useCallback((move: PreviewCameraMove) => send({ op: 'camera', ...move }), [send]),
    resetCamera: useCallback(() => send({ op: 'cameraReset' }), [send]),
    shadow: useCallback((on: boolean) => send({ op: 'shadow', on }), [send]),
    facecam: useCallback((rect: PreviewRect | null, canvasPx: PreviewCanvas) => send({ op: 'facecamRect', rect, canvasPx }), [send]),
    dormant: useCallback((on: boolean) => send({ op: 'dormant', on }), [send]),
    broadcastAudio: useCallback((on: boolean) => send({ op: 'broadcastAudio', on }), [send]),
    readout,
    reaction,
    ready,
    loads,
    state,
    attempt: clearedFor,
  };
}
