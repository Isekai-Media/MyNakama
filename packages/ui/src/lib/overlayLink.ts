import type { PersonaConfig } from '../api/types.ts';
import type { LibraryWorld } from '../api/avatar.ts';

const OVERLAY_PATH = '/overlay/avatar';
/** The worlds' OBS stages: `obs_stage_<style>`. The bare `obs_stage` (the plain one) left with the V1 library cut. */
const OBS_STAGE_PREFIX = 'obs_stage_';
const OBS_STAGE_NAME_PREFIX = /^OBS Stage\s*-\s*/i;

/** The persona the companion is: the one with the avatar on, else the first. */
export function companionPersona(personas: readonly Pick<PersonaConfig, 'id' | 'avatar'>[]): string | null {
  return (personas.find((p) => p.avatar?.enabled) ?? personas[0])?.id ?? null;
}

/** The OBS Browser Source URL: the daemon's own page (never the dev server's), naming the
 *  companion and, when chosen, the stage world. */
export function overlayUrl(settings: { host: string; port: number }, pick: { persona: string | null; world: string | null }): string {
  const query = new URLSearchParams();
  if (pick.persona) query.set('persona', pick.persona);
  if (pick.world) query.set('world', pick.world);
  const q = query.toString();
  return `http://${settings.host}:${settings.port}${OVERLAY_PATH}${q ? `?${q}` : ''}`;
}

/** The OBS stage worlds, by id. */
export function obsStageWorlds<W extends Pick<LibraryWorld, 'id' | 'name'>>(worlds: readonly W[]): W[] {
  return worlds.filter((w) => w.id.startsWith(OBS_STAGE_PREFIX)).sort((a, b) => a.id.localeCompare(b.id));
}

export function stageLabel(world: Pick<LibraryWorld, 'id' | 'name'>): string {
  return world.name.replace(OBS_STAGE_NAME_PREFIX, '') || world.id;
}

/**
 * The world named in the overlay link, applied through the overlay's scene command. A manifest-only
 * OBS stage (no world.glb) is fine: the engine takes a v2 stage manifest on that command and swaps to
 * its presenter (avatar/stage/fromUrl.ts, renderer `stageHost.takeManifest`).
 */
export function stageWorldFor(id: string | null, worlds: readonly Pick<LibraryWorld, 'id'>[]): { apply: string | null } {
  const world = id ? worlds.find((w) => w.id === id) : undefined;
  return { apply: world?.id ?? null };
}
