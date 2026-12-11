/**
 * One dragon source in the studio (the owner, 2026-11-03: "any changes that occur in the studio
 * (world, animations, etc) are seen in the OBS scene"). While an OBS source is live, the studio's controls drive the OBS
 * dragon through the daemon's relay, and the readout, the reaction marks and the loads are the OBS dragon's; a voice
 * audition stays the studio's own. With no OBS source, the preview's bridge is used unchanged.
 */
import type { StudioStateView } from '../../api/avatar.ts';
import type { ReportedReaction } from '../../lib/companionBehaviour.ts';
import { PREVIEW_CHANNEL, PREVIEW_LOAD_STAGES, readFromPreview, type PreviewEngineState, type PreviewLoadReport, type PreviewLoadStage, type StudioOp } from '../../lib/previewBridge.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';

type Renderer = { source: string };

/** An OBS source (an `overlay` renderer) is connected. */
export function liveInObs(renderers: readonly Renderer[]): boolean {
  return renderers.some((r) => r.source === 'overlay');
}

/** The spoken reply plays once: a studio preview speaks broadcast replies (conversation, chat `say`) exactly while no OBS
 *  source is connected; the OBS dragon speaks otherwise. The Companion Studio and the Humanoid studio share this rule. */
export function previewSpeaks(renderers: readonly Renderer[]): boolean {
  return !liveInObs(renderers);
}

export interface ObsView {
  state: PreviewEngineState | null;
  reaction: ReportedReaction | null;
  loads: Partial<Record<PreviewLoadStage, PreviewLoadReport>>;
}

const asObj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The daemon's view of the OBS dragon, read field by field by the preview bridge's own rules. */
export function obsView(view: StudioStateView | null): ObsView {
  const out: ObsView = { state: null, reaction: null, loads: {} };
  if (!view) return out;
  const s = asObj(view.state);
  const st = s ? readFromPreview({ ...s, channel: PREVIEW_CHANNEL, op: 'state' }) : null;
  if (st?.op === 'state') {
    const { channel: _c, op: _o, ...engine } = st;
    out.state = engine;
  }
  const r = asObj(view.reaction);
  const re = r ? readFromPreview({ channel: PREVIEW_CHANNEL, op: 'reaction', event: r.event, variant: r.variant }) : null;
  if (re?.op === 'reaction' && typeof r?.seq === 'number' && Number.isInteger(r.seq)) out.reaction = { event: re.event, variant: re.variant, seq: r.seq };
  for (const stage of PREVIEW_LOAD_STAGES) {
    const l = asObj(view.loads?.[stage]);
    const lo = l ? readFromPreview({ ...l, channel: PREVIEW_CHANNEL, op: 'load' }) : null;
    if (lo?.op === 'load' && lo.stage === stage) {
      const { channel: _c, op: _o, ...report } = lo;
      out.loads[stage] = report;
    }
  }
  return out;
}

/** The controls that drive the OBS dragon: each sends one studio op to `relay`. Built once per relay, so a consumer's
 *  effect keyed on a control (the lighting hour, the shadow) does not fire again on every readout. */
type RelayControls = Pick<PreviewBridge, 'play' | 'hour' | 'showcase' | 'camera' | 'resetCamera' | 'shadow' | 'facecam'>;

export function relayControls(relay: (op: StudioOp) => void): RelayControls {
  return {
    play: (clip) => relay({ op: 'play', clip }),
    hour: (hour) => relay({ op: 'hour', hour }),
    showcase: (on) => relay({ op: 'showcase', on }),
    camera: (move) => relay({ op: 'camera', ...move }),
    resetCamera: () => relay({ op: 'cameraReset' }),
    shadow: (on) => relay({ op: 'shadow', on }),
    facecam: (rect, canvasPx) => relay({ op: 'facecamRect', rect, canvasPx }),
  };
}

/** The studio's controls: the preview's bridge, or (live in OBS) the relayed controls, with the OBS dragon's readout. */
export function studioControl(bridge: PreviewBridge, live: boolean, obs: ObsView, relayed: RelayControls): PreviewBridge {
  if (!live) return bridge;
  const obsLoads = Object.keys(obs.loads).length > 0;
  return {
    ...bridge,
    ...relayed,
    can: { ...bridge.can, play: true, hour: true, showcase: true, spot: true, fly: true, camera: true, shadow: true, facecam: true, state: true, load: bridge.can.load || obsLoads },
    state: obs.state,
    reaction: obs.reaction,
    loads: { ...bridge.loads, ...obs.loads },
    ready: bridge.ready || obsLoads,
  };
}
