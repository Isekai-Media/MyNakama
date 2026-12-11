import { avatarAssetUrl } from '../../api/avatar.ts';
import { getOnboarding } from '../../api/onboarding.ts';
import { getSpecies } from '../../api/species.ts';
import { companionManifestRel } from '../../lib/species.ts';
import type { MenuFacts, MenuShell } from './menuModel.ts';

/** Onboarding's brain word, a can-send answer, and a package, folded into what the menu shows. */
export function menuFacts(brain: unknown, canSend: boolean, manifest: unknown, unread = false): MenuFacts {
  return { noBrain: brain === 'none', canSend, unread, manifest };
}

async function loadManifest(): Promise<unknown> {
  const snapshot = await getSpecies();
  const rel = companionManifestRel(snapshot.species.find((species) => species.id === snapshot.chosen));
  if (!rel) return null;
  const res = await fetch(avatarAssetUrl(rel));
  if (!res.ok) return null;
  return await res.json() as unknown;
}

/**
 * What the menu needs when it opens. Reads are GETs the page is already allowed; a failed read is a fact,
 * never a throw. The send itself stays in the shell.
 */
export async function readQuickMenuFacts(shell: MenuShell): Promise<MenuFacts> {
  const [brain, send, manifest] = await Promise.all([
    getOnboarding().then((state) => state.brain).catch(() => undefined),
    shell.canSend().then((ok) => ({ ok, unread: false })).catch(() => ({ ok: false, unread: true })),
    loadManifest().catch(() => null),
  ]);
  return menuFacts(brain, send.ok, manifest, send.unread);
}
