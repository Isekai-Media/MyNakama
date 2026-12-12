import type { LibraryWorld } from '../../api/avatar.ts';
import { LIGHTING, STUDIO_COPY, type LightingChoice } from '../../lib/companionStudio.ts';
import { OVERLAY_SIZES, desktopStage, pixelLabel, sizeLabel, stageChoiceLabel, type OverlaySize, type Pixels } from '../../lib/streamerSetup.ts';
import { Switch } from '../settings/rows/Row.tsx';
import { FrameCapControl } from '../../components/FrameCapControl.tsx';
import { ObsSources, type ObsSourcesProps } from './ObsSources.tsx';

const SELECT = 'px-2.5 py-1.5 rounded-lg bg-surface-raised border border-line text-ink text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70';
const LABEL = 'text-[10px] font-semibold text-ink-muted uppercase tracking-wider';
/** Why the stage size is locked, and the face cam greyed, while the companion is drawn on the desktop. */
export const DESKTOP_GREYED_LINE = 'Desktop mode follows your primary screen: the stage size is that resolution, and the face cam does not apply.';

export interface StripProps {
  stages: readonly LibraryWorld[];
  world: string | null;
  onWorld: (id: string) => void;
  lighting: LightingChoice['id'];
  canLight: boolean;
  onLighting: (choice: LightingChoice) => void;
  size: OverlaySize;
  screen: Pixels | null;
  onSize: (size: OverlaySize) => void;
  /** This world's stage shadow (saved per world). */
  shadow: boolean;
  onShadow: (on: boolean) => void;
  /** The face-cam frame's controls, on a world with an adjustable face-cam box only (null elsewhere). */
  facecam: { shown: boolean; onShown: (on: boolean) => void; onReset: () => void; custom: boolean } | null;
  /** The OBS environment's scene list and marks, while the OBS world is chosen (absent elsewhere). */
  obs?: ObsSourcesProps | null;
  /** Desktop mode is on (the companion is drawn on the desktop): the stage size shows the primary screen and cannot
   *  be changed, and the face cam is greyed. The world, lighting, shadow and frame rate stay as they are. */
  desktop?: boolean;
}

/** The top strip is the ENVIRONMENT (the companion's own settings live in the right panel): the world (the streamer setup's
 *  stage), the lighting (time of day, one dropdown), the stage size, the shadow of this world and, on a world with one, the face-cam
 *  frame (show it over the preview, Reset it to the world's box), and the scene's frame rate (the same FrameCapControl
 *  as Settings › Streamer; the OBS overlay and the preview below both draw at it). The size is what the OBS Browser
 *  Source is set to, so the preview below is that frame. In desktop mode that size is the primary screen instead,
 *  and choosing one is not offered: the saved stream size is left as it is. No companion setting belongs here. */
export function StudioStrip(p: StripProps) {
  const desktopPixels = desktopStage(p.screen);
  const desktopValue = `${desktopPixels.width}x${desktopPixels.height}`;
  return (
    <div role="group" aria-label={STUDIO_COPY.environment} className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <span className="text-[10px] font-semibold text-ink uppercase tracking-wider">{STUDIO_COPY.environment}</span>
      <label className="flex items-center gap-2">
        <span className={LABEL}>World</span>
        <select aria-label="World" value={p.world ?? ''} onChange={(e) => p.onWorld(e.target.value)} className={SELECT}>
          {p.stages.map((w) => (
            <option key={w.id} value={w.id}>{stageChoiceLabel(w)}</option>
          ))}
        </select>
      </label>
      {/* One dropdown, Follow the clock first; each choice is the same stored id as before. Without
          the engine's hour only Follow the clock can be chosen: the fixed hours are listed but disabled. */}
      <label className="flex items-center gap-2" title={p.canLight ? undefined : STUDIO_COPY.lightingSoon}>
        <span className={LABEL}>Lighting</span>
        <select
          aria-label="Lighting"
          value={p.lighting}
          onChange={(e) => {
            const choice = LIGHTING.find((l) => l.id === e.target.value);
            if (choice) p.onLighting(choice);
          }}
          className={SELECT}
        >
          {LIGHTING.map((l) => (
            <option key={l.id} value={l.id} disabled={l.hour !== null && !p.canLight}>{l.label}</option>
          ))}
        </select>
      </label>
      <label data-group="stage-size" className={`flex items-center gap-2 ${p.desktop ? 'opacity-50' : ''}`} title={p.desktop ? DESKTOP_GREYED_LINE : undefined}>
        <span className={LABEL}>Stage size</span>
        <select aria-label="Stage size" value={p.desktop ? desktopValue : p.size} disabled={p.desktop} onChange={(e) => { if (!p.desktop) p.onSize(e.target.value as OverlaySize); }} className={`${SELECT} disabled:cursor-not-allowed`}>
          {p.desktop ? (
            <option value={desktopValue}>{pixelLabel(desktopPixels)}</option>
          ) : (
            OVERLAY_SIZES.map((s) => (
              <option key={s} value={s}>{sizeLabel(s, p.screen)}</option>
            ))
          )}
        </select>
      </label>
      <div className="flex items-center gap-2" title={STUDIO_COPY.shadowSentence}>
        <span className={LABEL}>Shadow</span>
        <Switch on={p.shadow} label="Shadow" onChange={p.onShadow} />
      </div>
      <FrameCapControl compact />
      {p.facecam && (
        <div data-group="facecam" className={`flex items-center gap-2 ${p.desktop ? 'opacity-50' : ''}`} title={p.desktop ? DESKTOP_GREYED_LINE : STUDIO_COPY.facecamSentence}>
          <span className={LABEL}>Face cam</span>
          <Switch on={p.facecam.shown} label="Show the face-cam frame" disabled={p.desktop} onChange={p.facecam.onShown} />
          <button
            type="button"
            disabled={p.desktop || !p.facecam.custom}
            onClick={p.facecam.onReset}
            title={STUDIO_COPY.facecamReset}
            className="px-2.5 py-1.5 rounded-lg bg-surface-raised border border-line text-ink text-xs enabled:hover:bg-line enabled:cursor-pointer disabled:opacity-40"
          >
            Reset
          </button>
        </div>
      )}
      {p.obs && <ObsSources {...p.obs} />}
    </div>
  );
}
