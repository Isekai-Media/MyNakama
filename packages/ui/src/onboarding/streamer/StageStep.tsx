import { useEffect, useState } from 'react';
import { avatarAssetUrl, getAvatarWorlds, type LibraryWorld } from '../../api/avatar.ts';
import { watchObsScenes } from '../../api/obsScenes.ts';
import { useStreamerSetup } from '../../store/streamerSetup.ts';
import { useObsScene } from '../../store/obsScene.ts';
import { offeredStages, stageChoiceLabel, stageChoices } from '../../lib/streamerSetup.ts';
import { worldInForce } from '@nakama/contracts/obs';
import { StepFooter, type StepProps } from './StepFooter.tsx';
import { useOverlayLink } from './useOverlayLink.ts';

/** Step 1: the OBS stages as thumbs, with a live preview of the companion on the chosen one (the
 *  very page OBS will load). A choice is saved at once as the overlay link's `world=`. */
export function StageStep({ onNext, last }: StepProps) {
  const saved = useStreamerSetup((s) => s.view?.overlayWorld ?? null);
  const patch = useStreamerSetup((s) => s.patch);
  const [installed, setStages] = useState<LibraryWorld[]>([]);
  // The OBS world is offered only while OBS is connected, as in the Companion Studio. The setup fills the window in
  // place of the shell, whose watch feeds the app's OBS state, so the step holds its own while it shows.
  const obsConnected = useObsScene((s) => s.snapshot?.state === 'connected');
  const stages = offeredStages(installed, obsConnected);
  useEffect(() => watchObsScenes(useObsScene.getState().set), []);

  useEffect(() => {
    const controller = new AbortController();
    void getAvatarWorlds(controller.signal)
      .then(({ worlds }) => setStages(stageChoices(worlds)))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  // A saved world not offered now (the OBS world while OBS is off) shows as the first offered; it is never overwritten.
  const chosen = worldInForce(saved, stages.map((w) => w.id));
  const preview = useOverlayLink(chosen);
  return (
    <>
      <div role="radiogroup" aria-label="Where will it stand?" className="grid grid-cols-2 sm:grid-cols-3 gap-3 w-full">
        {stages.map((w) => {
          const selected = w.id === chosen;
          return (
            <button
              key={w.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => void patch({ overlayWorld: w.id }).catch(() => undefined)}
              className={[
                'rounded-xl border overflow-hidden flex flex-col text-left',
                selected ? 'border-accent bg-surface-raised' : 'border-line bg-surface hover:bg-surface-raised',
              ].join(' ')}
            >
              {w.thumbRel ? (
                <img src={avatarAssetUrl(w.thumbRel)} alt="" className="w-full aspect-video object-cover" draggable={false} />
              ) : (
                <span className="w-full aspect-video bg-surface-raised" aria-hidden="true" />
              )}
              <span className="px-3 py-2 text-sm font-medium">{stageChoiceLabel(w)}</span>
            </button>
          );
        })}
      </div>
      {preview && (
        <iframe
          key={preview}
          src={preview}
          title="Live preview"
          className="w-full max-w-xl aspect-video rounded-xl border border-line bg-surface pointer-events-none"
        />
      )}
      <StepFooter onNext={onNext} last={last} />
    </>
  );
}
