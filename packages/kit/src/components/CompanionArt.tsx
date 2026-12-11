import { companionArt, type ArtPose, type ArtTint } from '../art/companions.ts';

const TINT: Record<ArtTint, string> = {
  accent: 'bg-accent/15 border-accent/50 text-accent',
  'accent-2': 'bg-accent-2/15 border-accent-2/50 text-accent-2',
  info: 'bg-info/15 border-info/50 text-info',
};
const UNKNOWN = 'bg-surface-raised border-line text-ink-muted';

const SHAPE: Record<ArtPose, string> = {
  portrait: 'aspect-square rounded-card',
  hero: 'aspect-[3/2] rounded-card',
  resting: 'aspect-[3/2] rounded-card',
};
const SIZE: Record<'sm' | 'md' | 'lg', string> = { sm: 'w-16', md: 'w-28', lg: 'w-full' };
const INITIAL: Record<'sm' | 'md' | 'lg', string> = { sm: 'text-section', md: 'text-page-title', lg: 'text-page-title' };

/**
 * The companion's own picture, by companion id and pose: a slot, never baked-in art. The picture comes from the art
 * map (src/art/companions.ts); a companion or pose with no picture gets a token-tinted placeholder with its name.
 * `selected` rings it (the portrait picker); `loading` dims it while the companion's package loads.
 */
export function CompanionArt({ companion, pose = 'portrait', size = 'md', selected = false, loading = false, name }: {
  companion: string;
  pose?: ArtPose;
  size?: 'sm' | 'md' | 'lg';
  selected?: boolean;
  loading?: boolean;
  /** Overrides the map's name (a persona's display name). */
  name?: string;
}) {
  const entry = companionArt(companion);
  const label = name ?? entry?.name ?? companion;
  const src = entry?.art[pose] ?? null;
  return (
    <span
      data-kit="companion-art"
      data-companion={companion}
      data-pose={pose}
      data-placeholder={src ? undefined : 'true'}
      aria-busy={loading || undefined}
      className={[
        'relative shrink-0 overflow-hidden border flex flex-col items-center justify-center gap-1',
        SHAPE[pose],
        SIZE[size],
        entry ? TINT[entry.tint] : UNKNOWN,
        selected ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : '',
        loading ? 'animate-pulse opacity-60' : '',
      ].join(' ')}
    >
      {src ? (
        <img src={src} alt={label} className="absolute inset-0 size-full object-contain p-1" />
      ) : (
        <>
          <span aria-hidden className={`${INITIAL[size]} font-bold`}>{label.charAt(0).toUpperCase()}</span>
          {size !== 'sm' && <span className="text-caption font-medium text-center px-2">{label}</span>}
          <span className="sr-only">{`${label} (art pending)`}</span>
        </>
      )}
    </span>
  );
}
