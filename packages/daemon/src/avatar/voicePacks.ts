/**
 * Voice-pack IMPORT CONTRACT — the single interface between the authoring pipeline (exports
 * packs) and Nakama (imports + auditions + promotes them). See docs/engine/VOICE_ARCHITECTURE.md
 * → "VOICE PACK format". Voices are DATA, like worlds/clips: a pack is a folder
 *
 *   library/voices/<id>/  pack.json · model.onnx (or a pocket-tts voice vector) · assets… · preview.wav
 *
 * This module is the engine's importer: it VALIDATES `pack.json` against the contract
 * (rejecting anything without a cleared license), and DISCOVERS the packs on disk. The
 * headless audition (synthesize a fixed line) + the controlled promote (copy an approved export
 * into prod) build on these; the provider (packages/ui/src/avatar/speech/voice.ts) dispatches by
 * `family`. NOTHING auto-promotes — promote is manager_review → user-approve only.
 */
import { access, copyFile, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { libraryRoot } from './library.js';

/** Runtime families the provider can dispatch to. `pocket-tts` (free, onnxruntime-web/WASM) is
 *  the lite default; `chatterbox` is the PRO-LOCAL family (zero-shot clone, GPU runtime —
 *  wired by s-voice-pro-local); `piper`/`vits` are additional onnx families. */
type VoiceFamily = 'pocket-tts' | 'chatterbox' | 'piper' | 'vits';
type VoiceGender = 'female' | 'male' | 'neutral';
type VoiceTier = 'free' | 'pro';

const VOICE_FAMILIES: readonly VoiceFamily[] = ['pocket-tts', 'chatterbox', 'piper', 'vits'];
const VOICE_GENDERS: readonly VoiceGender[] = ['female', 'male', 'neutral'];
const VOICE_TIERS: readonly VoiceTier[] = ['free', 'pro'];
/** Engines the importer recognizes (others import but warn). `local-onnx` = free WASM
 *  runtime; `chatterbox-local` = the pro-local GPU runtime (s-voice-pro-local). */
const KNOWN_ENGINES: readonly string[] = ['local-onnx', 'chatterbox-local'];

/** Resale-critical provenance. `rightsCleared` MUST be true or the pack is rejected. */
interface VoicePackLicense {
  model?: string;
  data?: string;
  tool?: string;
  provenance?: string;
  rightsCleared: boolean;
}

/** A validated voice pack manifest (the shape the provider + UI consume). */
interface VoicePack {
  id: string;
  name: string;
  family: VoiceFamily;
  gender: VoiceGender;
  tier: VoiceTier;
  sampleRate: number;
  /** Runtime engine — the lite default is `local-onnx` (onnxruntime-web/WASM). */
  engine: string;
  defaults: { rate: number; pitch: number };
  tags: string[];
  license: VoicePackLicense;
  preview?: string;
  createdBy?: string;
  created?: string;
}

type VoicePackParse =
  | { ok: true; pack: VoicePack; warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[] };

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Validate a raw `pack.json` against the import contract. Collects ALL problems (so the
 * package's author sees everything to fix in one pass), never throws. `opts.id` = the folder name;
 * a mismatch with the manifest `id` is a warning (the folder is canonical on disk).
 *
 * HARD REJECTS (resale + runtime safety): missing/invalid id·name·family·gender·tier·
 * sampleRate, and — critically — a missing `license` or `license.rightsCleared !== true`.
 */
export function parseVoicePack(raw: unknown, opts: { id?: string } = {}): VoicePackParse {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(raw)) return { ok: false, errors: ['pack.json must be a JSON object'], warnings };

  const str = (k: string): string => (typeof raw[k] === 'string' ? (raw[k] as string).trim() : '');
  const id = str('id');
  const name = str('name');
  const family = str('family') as VoiceFamily;
  const gender = str('gender') as VoiceGender;
  const tier = str('tier') as VoiceTier;
  const engine = str('engine') || 'local-onnx';
  const sampleRate = typeof raw.sampleRate === 'number' ? raw.sampleRate : NaN;

  if (!id) errors.push('id: required non-empty string');
  if (!name) errors.push('name: required non-empty string');
  if (!VOICE_FAMILIES.includes(family)) errors.push(`family: must be one of ${VOICE_FAMILIES.join('|')}`);
  if (!VOICE_GENDERS.includes(gender)) errors.push(`gender: must be one of ${VOICE_GENDERS.join('|')}`);
  if (!VOICE_TIERS.includes(tier)) errors.push(`tier: must be one of ${VOICE_TIERS.join('|')}`);
  if (!(sampleRate > 0)) errors.push('sampleRate: required positive number (e.g. 24000)');
  if (!KNOWN_ENGINES.includes(engine)) warnings.push(`engine "${engine}" is not a known runtime (${KNOWN_ENGINES.join('|')})`);

  // License block is MANDATORY (resale provenance + rightsCleared) — the headline gate.
  const lic = raw.license;
  if (!isObj(lic)) {
    errors.push('license: required object with provenance + rightsCleared');
  } else if (lic.rightsCleared !== true) {
    errors.push('license.rightsCleared: must be true — a pack with uncleared rights is rejected');
  }

  if (opts.id && id && opts.id !== id) {
    warnings.push(`folder "${opts.id}" != manifest id "${id}" — the folder name is canonical on disk`);
  }

  if (errors.length) return { ok: false, errors, warnings };

  const def = isObj(raw.defaults) ? raw.defaults : {};
  const pack: VoicePack = {
    id,
    name,
    family,
    gender,
    tier,
    sampleRate,
    engine,
    defaults: {
      rate: typeof def.rate === 'number' ? def.rate : 1.0,
      pitch: typeof def.pitch === 'number' ? def.pitch : 0.0,
    },
    tags: Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string') : [],
    license: {
      model: isObj(lic) && typeof lic.model === 'string' ? lic.model : undefined,
      data: isObj(lic) && typeof lic.data === 'string' ? lic.data : undefined,
      tool: isObj(lic) && typeof lic.tool === 'string' ? lic.tool : undefined,
      provenance: isObj(lic) && typeof lic.provenance === 'string' ? lic.provenance : undefined,
      rightsCleared: true,
    },
    preview: typeof raw.preview === 'string' ? raw.preview : undefined,
    createdBy: str('createdBy') || undefined,
    created: str('created') || undefined,
  };
  return { ok: true, pack, warnings };
}

/** Family-specific files a pack folder is expected to contain (for audition/promote checks).
 *  pocket-tts = a small voice vector (model is shared/fetched); chatterbox = a `ref.wav` to clone
 *  (model is the shared GPU runtime); piper/vits = a per-pack `model.onnx`. */
export function expectedPackFiles(family: VoiceFamily): string[] {
  switch (family) {
    case 'pocket-tts':
      return ['pack.json'];
    case 'chatterbox':
      return ['pack.json', 'ref.wav'];
    default:
      return ['pack.json', 'model.onnx'];
  }
}

/**
 * Discover + validate every voice pack under `<root>/voices/`. Returns the valid packs and,
 * separately, the rejected folders with their reasons (surfaced to the package's author).
 * Missing dir → empty (no packs shipped yet is normal).
 */
export async function discoverVoicePacks(
  root: string = join(libraryRoot(), 'voices'),
): Promise<{ root: string; packs: VoicePack[]; rejected: Array<{ id: string; errors: string[] }> }> {
  const packs: VoicePack[] = [];
  const rejected: Array<{ id: string; errors: string[] }> = [];
  let dirents;
  try {
    dirents = await readdir(root, { withFileTypes: true });
  } catch {
    return { root, packs, rejected };
  }
  for (const d of dirents) {
    if (!d.isDirectory()) continue;
    const id = d.name;
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(join(root, id, 'pack.json'), 'utf8'));
    } catch {
      rejected.push({ id, errors: ['pack.json missing or not valid JSON'] });
      continue;
    }
    const res = parseVoicePack(raw, { id });
    if (res.ok) packs.push(res.pack);
    else rejected.push({ id, errors: res.errors });
  }
  return { root, packs, rejected };
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Controlled PROMOTE — copy an APPROVED voice pack from a voice-making export into Nakama's
 * prod voices dir (`library/voices/<id>/`) so the provider can list it. DELIBERATE only (never
 * call it automatically — it runs after manager_review → user-approve):
 *   1. re-validates the manifest (refuses an invalid / uncleared-license pack),
 *   2. copies ONLY the contract files for the family (+ the preview), not stray working files,
 *   3. writes atomically (temp dir → rename) and refuses to clobber an existing pack unless
 *      `overwrite` is set.
 * `destRoot` overrides the prod voices dir (used by tests).
 */
export async function promoteVoicePack(
  srcDir: string,
  opts: { destRoot?: string; overwrite?: boolean } = {},
): Promise<{ ok: true; id: string; dest: string; files: string[] } | { ok: false; errors: string[] }> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(join(srcDir, 'pack.json'), 'utf8'));
  } catch {
    return { ok: false, errors: ['pack.json missing or not valid JSON in source'] };
  }
  const res = parseVoicePack(raw);
  if (!res.ok) return { ok: false, errors: res.errors };
  const pack = res.pack;

  // Curated copy set = the family's contract files + the preview (deduped).
  const files = [
    ...new Set([...expectedPackFiles(pack.family), ...(pack.preview ? [pack.preview] : [])]),
  ];
  const missing: string[] = [];
  for (const f of files) if (!(await exists(join(srcDir, f)))) missing.push(f);
  if (missing.length) return { ok: false, errors: [`source missing required file(s): ${missing.join(', ')}`] };

  const root = opts.destRoot ?? join(libraryRoot(), 'voices');
  const dest = join(root, pack.id);
  if ((await exists(dest)) && !opts.overwrite) {
    return { ok: false, errors: [`'${pack.id}' is already promoted — pass overwrite to replace it`] };
  }

  const tmp = join(root, `.promoting-${pack.id}`);
  try {
    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    for (const f of files) await copyFile(join(srcDir, f), join(tmp, f));
    await rm(dest, { recursive: true, force: true }); // clobber only reached when overwrite OR absent
    await rename(tmp, dest); // atomic swap on the same filesystem
  } catch (err) {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    return { ok: false, errors: [`promote copy failed: ${err instanceof Error ? err.message : 'error'}`] };
  }
  return { ok: true, id: pack.id, dest, files };
}
