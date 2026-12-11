/**
 * The installed companion's Tasks warning. The shape check is taskLabels.ts; this only reads the package
 * Settings already points at and asks that check. A package with no Tasks set, or a set the engine can play, is no line.
 */
import { avatarAssetUrl } from '../../../api/avatar.ts';
import { readManifest } from '../../../avatar/companion/package/manifestV2.ts';
import { taskWarningLines } from '../../../avatar/companion/package/taskLabels.ts';

/** The warning lines in one companion.json. Empty when it is not a manifest the engine can read. */
export function warningsForManifest(raw: unknown): string[] {
  const man = readManifest(raw).value;
  return man ? taskWarningLines(man.clips) : [];
}

/** The chosen companion's companion.json, through the library asset route. A missed read is no line, never a throw. */
export async function loadTaskWarnings(rel: string | null, signal?: AbortSignal): Promise<string[]> {
  if (!rel) return [];
  try {
    const res = await fetch(avatarAssetUrl(rel), { signal });
    if (!res.ok) return [];
    return warningsForManifest(await res.json());
  } catch {
    return [];
  }
}
