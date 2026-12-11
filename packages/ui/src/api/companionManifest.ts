import { avatarAssetUrl } from './avatar.ts';

/**
 * The chosen companion's own `companion.json`, as written (the file the stage loads, through the library asset route):
 * the Movement tab reads which moves an energy draws on from it (`lib/energyMoves.ts`), labels included, which the
 * engine's reader does not keep. Null for no companion; undefined for a failed read (the caller may try again). Never throws.
 */
export async function readCompanionManifest(manifestRel: string | null, signal?: AbortSignal): Promise<unknown | null | undefined> {
  if (!manifestRel) return null;
  try {
    const res = await fetch(avatarAssetUrl(manifestRel), { signal });
    return res.ok ? ((await res.json()) as unknown) : undefined;
  } catch {
    return undefined;
  }
}
