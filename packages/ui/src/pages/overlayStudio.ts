/**
 * The OBS page applies the studio's ops (one dragon source, through one contract): each op is read by the
 * bridge's own rules (`readStudioOp`) and applied through the preview's one mapping (`actOnPreview`), so there is no
 * second copy; a `world` goes to the page's world swap. The ops arrive through the stage hook `onStudioOp`
 * (the renderer's `useAvatarStage`); a page without it subscribes to nothing.
 */
import { useEffect, useRef } from 'react';
import { PREVIEW_CHANNEL, readStudioOp, type ToPreview } from '../lib/previewBridge.ts';
import { actOnPreview, type PreviewStage } from './overlayPreview.ts';

export interface StudioOpStage extends PreviewStage {
  onStudioOp?: (cb: (op: unknown) => void) => () => void;
}

/** Apply one studio op; false (nothing done) when it is not one the OBS page may act on. */
export function applyStudioOp(stage: PreviewStage, raw: unknown, onWorld: (world: string | null) => void): boolean {
  const op = readStudioOp(raw);
  if (!op) return false;
  if (op.op === 'world') onWorld(op.world);
  else actOnPreview(stage, { channel: PREVIEW_CHANNEL, ...op } as ToPreview);
  return true;
}

/** Subscribe the page to the studio's ops for as long as it lives. */
export function useStudioOps(stage: StudioOpStage, onWorld: (world: string | null) => void): void {
  const latest = useRef({ stage, onWorld });
  latest.current = { stage, onWorld };
  const { onStudioOp } = stage;
  useEffect(() => onStudioOp?.((op) => { applyStudioOp(latest.current.stage, op, latest.current.onWorld); }), [onStudioOp]);
}
