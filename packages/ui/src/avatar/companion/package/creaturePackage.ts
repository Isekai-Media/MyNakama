/**
 * A creature package: what one creature's folder declares, read once per load. Data only, never a three.js object: the
 * skeleton and the clips stay in `prop.glb` (the renderer loads it) and the actor binds the two (actor.ts).
 *
 * The folder holds `creature.json` (the engine's card: clips, behaviour, speeds, turns), `tolerances.json` (each clip's
 * variation, optional) and `prop.json` (the library's entry, whose `creature` block names the creature's id, family,
 * rig and kind). A sibling file's URL is the card's URL with its file name replaced: the library serves
 * `…/asset?rel=<encoded path>`, so joining URL paths would break it.
 *
 * Manifest v2 (the authoring pipeline's `companion.json`, `@nakama/contracts/companion`) loads through the same door: the file
 * at the URL is read once and its `manifest` field chooses. No field (or `manifest: 1`) is a v1 card; `manifest: 2`
 * is a v2 companion, read with the skeleton family its `skeleton.family` names (manifestV2.ts); any other number is refused.
 */
import { readCompanion, type CompanionData } from '../behaviour.ts';
import { variationFrom } from './variation.ts';
import { ownPath, readFamily, readManifest } from './manifestV2.ts';
import type { ClipVariation } from '../../contracts/variation.ts';
import { resourceCache, type LoadSteps } from '../../loadTimer.ts';
import { COMPANION_MANIFEST_VERSION, type CompanionFamily, type CompanionManifest } from '@nakama/contracts/companion';

type Log = (level: 'debug' | 'info' | 'warn', msg: string) => void;

const CARD_FILE = 'creature.json';
/** The kind of a package that names none. */
const DEFAULT_KIND = 'companion';

export interface CreaturePackage {
  /** A v1 card (`creature.json`). */
  manifest: 1;
  /** `creature.id` in prop.json; the card's id when the folder has no prop.json. */
  id: string;
  family: string | null;
  rig: string | null;
  /** What the creature is, in its package's own word (`creature.kind`); 'companion' when it names none. Never its display name. */
  kind: string;
  /** The creature card, read (`readCompanion`). */
  card: CompanionData;
  /** Each clip's tolerances as a lookup; null when the folder has none (or they are refused): every clip as authored. */
  variation: ((clip: string) => ClipVariation) | null;
  /** A file beside the card, by its name in the folder; null for a package built in memory (no folder). */
  file(name: string): string | null;
}

/**
 * A v2 companion: its manifest and its skeleton family, as data. The clips and the model are files beside the manifest
 * (`file(clip.file)`); the engine that plays them takes this package as it is.
 */
export interface CompanionPackageV2 {
  manifest: typeof COMPANION_MANIFEST_VERSION;
  /** The manifest's `id`. */
  id: string;
  /** The manifest's `family`. */
  family: string;
  /** What the companion is, in the manifest's own word (`kind`). Never its display name. */
  kind: string;
  companion: CompanionManifest;
  skeleton: CompanionFamily;
  /** A file by its path relative to the manifest (`clips/walk.glb`); null for a path that leaves the companion's own folder (any `..`), or a package with no folder. */
  file(rel: string): string | null;
}

/** Either package, told apart by `manifest`. */
type CompanionPackage = CreaturePackage | CompanionPackageV2;

/** The parts of prop.json's `creature` block the package reads; an unreadable entry reads as none. */
interface Identity { id?: string; family?: string; rig?: string; kind?: string }

/** The URL of `name` beside the card: the card's file name (its last occurrence) replaced. */
function sibling(cardUrl: string, name: string): string {
  const at = cardUrl.lastIndexOf(CARD_FILE);
  return at < 0 ? cardUrl : cardUrl.slice(0, at) + name + cardUrl.slice(at + CARD_FILE.length);
}

/** Joins a relative path onto a directory's segments; null when it is absolute, not plain, or climbs out of the root. */
function joinRel(dir: string[], rel: string): string | null {
  if (!rel || rel.startsWith('/') || rel.includes('\\') || rel.includes(':')) return null;
  const out = [...dir];
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join('/');
}

/**
 * The URL of `rel` resolved against the file at `url`: inside the library's encoded `rel=` parameter when the URL has
 * one, else on the URL's own path. Null when `rel` would leave the root, or the URL's `rel=` is not a readable escape.
 */
export function besideFile(url: string, rel: string): string | null {
  const q = /([?&]rel=)([^&#]*)/.exec(url);
  if (q) {
    let at: string;
    try { at = decodeURIComponent(q[2]!); } catch { return null; } // a bad percent escape is no path
    const joined = joinRel(at.split('/').slice(0, -1), rel);
    return joined === null ? null : url.slice(0, q.index + q[1]!.length) + encodeURIComponent(joined) + url.slice(q.index + q[0].length);
  }
  const cut = url.search(/[?#]/), path = cut < 0 ? url : url.slice(0, cut), tail = cut < 0 ? '' : url.slice(cut);
  const lead = path.startsWith('/') ? '/' : '';
  const joined = joinRel((lead ? path.slice(1) : path).split('/').slice(0, -1), rel);
  return joined === null ? null : lead + joined + tail;
}

async function fetchJson(url: string): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    const res = await fetch(url);
    return res.ok ? { ok: true, value: await res.json() } : { ok: false };
  } catch {
    return { ok: false };
  }
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

function identityOf(prop: unknown): Identity {
  const c = prop && typeof prop === 'object' ? (prop as { creature?: unknown }).creature : undefined;
  if (!c || typeof c !== 'object') return {};
  const r = c as Record<string, unknown>;
  const out: Identity = {};
  for (const key of ['id', 'family', 'rig', 'kind'] as const) { const v = text(r[key]); if (v) out[key] = v; }
  return out;
}

function assemble(card: unknown, tolerances: unknown, identity: Identity, file: (name: string) => string | null, log: Log): CreaturePackage | null {
  const { data, reasons } = readCompanion(card);
  if (!data) {
    if (reasons.length) log('warn', `companion behaviour refused: ${reasons.join('; ')}`);
    return null;
  }
  const variation = variationFrom(tolerances, (m) => log('warn', `companion '${data.id}': ${m}`));
  return { manifest: 1, id: identity.id ?? data.id, family: identity.family ?? null, rig: identity.rig ?? null, kind: identity.kind ?? DEFAULT_KIND, card: data, variation, file };
}

/** A v2 package from a manifest and family already read; `file` resolves beside the manifest (none: every file null). */
export function packageFromManifest(companion: CompanionManifest, skeleton: CompanionFamily, file: (rel: string) => string | null = () => null): CompanionPackageV2 {
  return { manifest: COMPANION_MANIFEST_VERSION, id: companion.id, family: companion.family, kind: companion.kind, companion, skeleton, file };
}

/** The v2 package from a parsed manifest at `url`, its family fetched beside it; null (the reason logged once) when either is refused. */
async function readV2(url: string, raw: unknown, log: Log): Promise<{ pkg: CompanionPackageV2 | null; read: string[] }> {
  const m = readManifest(raw);
  if (!m.value) {
    log('warn', `companion manifest refused: ${m.reasons.join('; ')}`);
    return { pkg: null, read: [url] };
  }
  const companion = m.value, at = companion.skeleton.family, familyUrl = besideFile(url, at);
  if (!familyUrl) {
    log('warn', `companion '${companion.id}': skeleton.family '${at}' leaves the library`);
    return { pkg: null, read: [url] };
  }
  const fetched = await fetchJson(familyUrl);
  const f = fetched.ok ? readFamily(fetched.value) : { value: null, reasons: ['it does not load'] };
  let refused = f.value ? null : f.reasons.join('; ');
  if (f.value && f.value.family !== companion.family) refused = `it is '${f.value.family}', the manifest's family is '${companion.family}'`;
  if (refused !== null || !f.value) {
    log('warn', `companion '${companion.id}': family '${at}' refused: ${refused}`);
    return { pkg: null, read: [url, familyUrl] };
  }
  return { pkg: packageFromManifest(companion, f.value, (rel) => (ownPath(rel) ? besideFile(url, rel) : null)), read: [url, familyUrl] };
}

/**
 * Read the package at `url`, inside the load's `card.fetch` step: a v1 card (then its tolerances, then prop.json) or a
 * v2 manifest (then its family), chosen by the file's `manifest` field. Null when the file does not load (the step
 * never ends, so nothing is sent), names a manifest this engine does not read, or is refused (the reasons logged).
 * For v1: absent tolerances vary nothing; an absent or unreadable prop.json leaves the kind 'companion'.
 */
export async function readPackage(url: string, log: Log = () => undefined, steps?: LoadSteps): Promise<CompanionPackage | null> {
  steps?.begin('card.fetch');
  const card = await fetchJson(url);
  if (!card.ok) return null;
  const manifest = card.value && typeof card.value === 'object' ? (card.value as { manifest?: unknown }).manifest : undefined;
  if (manifest !== undefined && manifest !== 1) { // `manifest: 1` IS a v1 card
    if (manifest !== COMPANION_MANIFEST_VERSION) {
      log('warn', `companion manifest ${JSON.stringify(manifest)} is not one this engine reads (a v1 card, or manifest ${COMPANION_MANIFEST_VERSION})`);
      steps?.end('card.fetch', { cache: resourceCache([url]) });
      return null;
    }
    const { pkg, read } = await readV2(url, card.value, log);
    steps?.end('card.fetch', { cache: resourceCache(read) });
    return pkg;
  }
  const tolerances = await fetchJson(sibling(url, 'tolerances.json'));
  const prop = await fetchJson(sibling(url, 'prop.json'));
  steps?.end('card.fetch', { cache: resourceCache([url]) }); // the card's word (the small files beside it are not read)
  return assemble(card.value, tolerances.ok ? tolerances.value : undefined, identityOf(prop.ok ? prop.value : undefined), (name) => sibling(url, name), log);
}

/** A package from a card already parsed (no folder): the card's id, kind 'companion', no sibling files. */
export function packageFromCard(card: unknown, tolerances: unknown, log: Log = () => undefined): CreaturePackage | null {
  return assemble(card, tolerances, {}, () => null, log);
}
