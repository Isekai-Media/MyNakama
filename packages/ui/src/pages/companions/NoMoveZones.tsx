import { NoEntryMark } from '@nakama/kit';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';
import type { NoMoveMark } from './noMoveZones.ts';

/**
 * The no-movement zones over the Studio's preview (the face cam today): each one the kit's no-entry mark, an X and
 * "No movement", at the preview's scale. Drawn under the face-cam frame, and nothing here takes the pointer, so the frame still drags.
 */
export function NoMoveZones({ marks, scale }: { marks: readonly NoMoveMark[]; scale: number }) {
  return (
    <div className="absolute inset-0 pointer-events-none" data-no-move-zones>
      {marks.map((m) => (
        <NoEntryMark
          key={m.id}
          label={STUDIO_COPY.noMovement}
          shape={m.shape}
          at={{ left: m.rect.x * scale, top: m.rect.y * scale, width: m.rect.w * scale, height: m.rect.h * scale }}
        />
      ))}
    </div>
  );
}
