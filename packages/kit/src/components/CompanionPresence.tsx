import { CompanionArt } from './CompanionArt.tsx';
import type { ArtPose } from '../art/companions.ts';

/** The pose each presence shows: asleep is the resting pose, awake the hero (the same 3:2 shape, so nothing moves). */
export const PRESENCE_POSE: Record<'asleep' | 'awake', ArtPose> = { asleep: 'resting', awake: 'hero' };

/**
 * The companion's presence (SPEC.md, Gallery groups, Companion): asleep while it is not running, awake once it runs.
 * The adopting screen says which; the component never reads a connection itself. It says whether the companion is
 * with you, never whether something is wrong: a fault is the status pill's or the action banner's. The picture comes
 * from the art map by companion id, so an unknown companion gets the placeholder.
 */
export function CompanionPresence({ companion, awake, name, caption = true }: {
  companion: string;
  /** True while the companion is running. */
  awake: boolean;
  /** Overrides the map's name (a persona's display name). */
  name?: string;
  /** The small line under the picture ("Asleep" or "Awake"). */
  caption?: boolean;
}) {
  const presence = awake ? 'awake' : 'asleep';
  return (
    <span data-kit="companion-presence" data-presence={presence} className="flex flex-col gap-1.5 w-full">
      <CompanionArt companion={companion} pose={PRESENCE_POSE[presence]} size="lg" name={name} />
      {caption && <span className="px-2 text-caption text-ink-muted">{awake ? 'Awake' : 'Asleep'}</span>}
    </span>
  );
}
