/**
 * The companion art map: the ONE file that says which picture each companion shows. The ids are the shipped
 * companions' folder ids (Nakama's `library/companions/index.json`: winged-quadruped/dragon and
 * ground-quadruped/fox, the two V1 companions; the daemon's `SpeciesInfo.id`).
 *
 * The illustrations live in packages/kit/assets/companions/
 * as <file>-<pose>.webp with alpha (the files keep the names they had before the companion home of 2026-12-07:
 * dragon-upgraded-* is the dragon, darkfox-* the fox), sized to 2x the largest box the gallery renders each pose at (a 2560-wide layout):
 * portraits 224 x 224, hero 1254 x 836, resting 1128 x 752. The full-size PNG originals are kept outside this repo;
 * never commit them here. Show them with object-contain so horns, ears and
 * tails stay in frame. A companion or pose with no file is null here, and
 * CompanionArt draws a token-tinted placeholder with the name. A new picture: add the file and its line here,
 * nothing else changes. A looping clip per pose is a reserved slot (SPEC.md, Companion art): not built.
 */
export type CompanionId = 'dragon' | 'fox';
export type ArtPose = 'portrait' | 'hero' | 'resting';

/** The token family a placeholder is tinted with, so each companion reads apart before its art exists. */
export type ArtTint = 'accent' | 'accent-2' | 'info';

export interface CompanionArtEntry {
  id: CompanionId;
  name: string;
  tint: ArtTint;
  art: Record<ArtPose, string | null>;
}

// One literal URL per file, so the bundler resolves and ships each one.

export const COMPANION_ART: Record<CompanionId, CompanionArtEntry> = {
  'dragon': {
    id: 'dragon', name: 'Dragon', tint: 'accent',
    art: {
      portrait: new URL('../../assets/companions/dragon-upgraded-portrait.webp', import.meta.url).href,
      hero: new URL('../../assets/companions/dragon-upgraded-hero.webp', import.meta.url).href,
      resting: new URL('../../assets/companions/dragon-upgraded-resting.webp', import.meta.url).href,
    },
  },
  fox: {
    id: 'fox', name: 'Fox', tint: 'accent-2',
    art: {
      portrait: new URL('../../assets/companions/darkfox-portrait.webp', import.meta.url).href,
      hero: new URL('../../assets/companions/darkfox-hero.webp', import.meta.url).href,
      resting: new URL('../../assets/companions/darkfox-resting.webp', import.meta.url).href,
    },
  },
};

export const COMPANION_IDS = Object.keys(COMPANION_ART) as CompanionId[];

/** The entry for an id, or null for a companion the map does not know (a newly imported one). */
export function companionArt(id: string): CompanionArtEntry | null {
  return (COMPANION_ART as Record<string, CompanionArtEntry>)[id] ?? null;
}
