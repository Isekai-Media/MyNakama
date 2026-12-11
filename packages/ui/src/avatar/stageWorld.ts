/**
 * The studio's `world` op on the OBS source (one dragon source, frozen contract 3): a world name becomes the `scene`
 * command the overlay page fires when it loads a world (its library asset URL, its manifest and its camera mode), to be
 * run on THIS page's renderer only. The relay already reaches every OBS source, so a broadcast from each would play it
 * twice.
 */
import { avatarAssetUrl, getAvatarWorlds, type AvatarCommand, type LibraryWorld } from '../api/avatar.ts';
import { OBS_ENVIRONMENT_WORLD, TRIMMED_FLOOR_WORLDS } from '@nakama/contracts/settings';

type SceneCommand = Extract<AvatarCommand, { cmd: 'scene' }>;
/** The worlds trimmed from the studio's choices (the plain stage and the cloud, grass, snow and wood floors) load as the
 *  OBS environment. */
const TRIMMED_FLOORS: readonly string[] = TRIMMED_FLOOR_WORLDS;
type Camera = NonNullable<SceneCommand['camera']>;

/** Where the world comes from (the library and its asset URL); injectable for the tests. */
export interface StageWorldSource {
  worlds(): Promise<Array<Pick<LibraryWorld, 'id' | 'rel' | 'meta'> | { id: string; rel: string; meta: Record<string, unknown> }>>;
  assetUrl(rel: string): string;
}

const LIBRARY: StageWorldSource = {
  worlds: async () => (await getAvatarWorlds()).worlds,
  assetUrl: avatarAssetUrl,
};

/** The scene command for this world, or null when the library has no such world. */
export async function stageWorldCommand(asked: string, src: StageWorldSource = LIBRARY): Promise<SceneCommand | null> {
  const world = TRIMMED_FLOORS.includes(asked) ? OBS_ENVIRONMENT_WORLD : asked;
  const w = (await src.worlds()).find((x) => x.id === world);
  if (!w) return null;
  const meta = w.meta as SceneCommand['scene'] & { camera?: { mode?: Camera } };
  return { cmd: 'scene', world: src.assetUrl(w.rel), scene: meta, camera: meta?.camera?.mode ?? 'birdseye' };
}
