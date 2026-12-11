/**
 * The scene look: one small JPEG of OBS's current program scene, taken only when the skill-book entry asks.
 * It opens its own short read-only connection (`ObsReader`), reads the program scene (`GetSceneList`), asks for
 * one screenshot of it (`GetSourceScreenshot`), and closes. The constructor connects to nothing, and there is no
 * timer or poll. Every failure is a named refusal; it never throws.
 *
 * The bytes never leak: `image` is not enumerable, so a serialised or logged result never carries it. The scene
 * name and whatever the picture shows are outside text (chat overlays show viewers' words): fence them.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isSceneName } from '@nakama/contracts/obs';
import { ObsError, ObsReader } from './obsReader.js';

/** The width OBS scales the picture to, in px; OBS keeps the aspect ratio. */
export const SCENE_LOOK_WIDTH = 768;
/** obs-websocket's imageCompressionQuality, 0..100. */
export const SCENE_LOOK_JPEG_QUALITY = 70;
/** The rate cap: one look per this many ms. */
export const SCENE_LOOK_MIN_INTERVAL_MS = 5_000;
/** The size cap on the decoded JPEG. */
export const SCENE_LOOK_MAX_BYTES = 1536 * 1024;
/** A screenshot is rendered by OBS before it answers, so a look waits a little longer than the setup check. */
const LOOK_TIMEOUT_MS = 5_000;
const SAVED_PREFIX = 'scene-look-';
const SAVED_SUFFIX = '.jpg';
const JPEG_DATA_URI = /^data:image\/jpe?g;base64,([A-Za-z0-9+/]*={0,2})$/;

export type SceneLookRefusal =
  /** OBS is off, on another port, silent, or did not answer in time. */
  | 'not-connected' | 'password-needed' | 'password-wrong' | 'not-obs'
  | 'no-program-scene' | 'refused' | 'bad-image' | 'too-large' | 'too-soon';

/** Never spread a look: the bytes are not enumerable, so a copy keeps the type and loses `image`. */
export type SceneLook =
  | { ok: true; scene: string; mime: 'image/jpeg'; bytes: number; takenAt: number; readonly image: Uint8Array }
  | { ok: false; refusal: SceneLookRefusal; retryInMs?: number };

interface SceneLookerDeps {
  connection: () => { url: string; password: string | null };
  /** The picture's width (Settings → Screenshots, `lookWidth`); absent, `SCENE_LOOK_WIDTH`. */
  width?: () => number;
  now?: () => number;
  timeoutMs?: number;
}

const refusal = (r: SceneLookRefusal): SceneLook => ({ ok: false, refusal: r });

function problemRefusal(err: unknown): SceneLookRefusal {
  if (!(err instanceof ObsError)) return 'refused';
  return err.kind === 'unreachable' ? 'not-connected' : err.kind;
}

/** The JPEG inside OBS's data URI, or null when it is not one. */
function decodeJpeg(imageData: unknown): Buffer | null {
  if (typeof imageData !== 'string') return null;
  const m = JPEG_DATA_URI.exec(imageData);
  if (!m?.[1]) return null;
  const bytes = Buffer.from(m[1], 'base64');
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? bytes : null;
}

export class SceneLooker {
  private lastAt = -Infinity;
  private open = false;
  private readonly now: () => number;

  constructor(private readonly deps: SceneLookerDeps) {
    this.now = deps.now ?? Date.now;
  }

  /**
   * One look, on demand. Never throws. Inside the rate cap it is too-soon with retryInMs; while another look is
   * still open (a stalled OBS can hold one past the cap) it is too-soon with no retryInMs, since nobody knows when
   * OBS will answer. The slot and the open flag are both set before the first await and the flag clears only when
   * the look has closed its socket, so two looks at once never both reach OBS.
   */
  async lookAtScene(): Promise<SceneLook> {
    const at = this.now();
    const wait = this.lastAt + SCENE_LOOK_MIN_INTERVAL_MS - at;
    if (wait > 0) return { ok: false, refusal: 'too-soon', retryInMs: wait };
    if (this.open) return refusal('too-soon');
    this.lastAt = at;
    this.open = true;
    try {
      return await this.look(at);
    } finally {
      this.open = false;
    }
  }

  private async look(at: number): Promise<SceneLook> {
    let reader: ObsReader;
    try {
      reader = await ObsReader.connect({ ...this.deps.connection(), timeoutMs: this.deps.timeoutMs ?? LOOK_TIMEOUT_MS });
    } catch (err) {
      return refusal(problemRefusal(err));
    }
    try {
      const list = await reader.request<{ currentProgramSceneName?: unknown }>('GetSceneList');
      const scene = list.currentProgramSceneName;
      if (!isSceneName(scene)) return refusal('no-program-scene');
      const shot = await reader.request<{ imageData?: unknown }>('GetSourceScreenshot', {
        sourceName: scene, imageFormat: 'jpg', imageWidth: this.deps.width?.() ?? SCENE_LOOK_WIDTH, imageCompressionQuality: SCENE_LOOK_JPEG_QUALITY,
      });
      const image = decodeJpeg(shot.imageData);
      if (!image) return refusal('bad-image');
      if (image.length > SCENE_LOOK_MAX_BYTES) return refusal('too-large');
      const look = { ok: true as const, scene, mime: 'image/jpeg' as const, bytes: image.length, takenAt: at };
      Object.defineProperty(look, 'image', { value: new Uint8Array(image), enumerable: false });
      return look as SceneLook;
    } catch (err) {
      return refusal(problemRefusal(err));
    } finally {
      reader.close();
    }
  }
}

/**
 * Writes <dir>/scene-look-<uuid>.jpg, calls use(path), and when use settles, either way, hands the file to `keep`
 * (which moves it to the screenshots' home, or deletes it) and then removes whatever is still at the path. The
 * folder only ever holds the one picture being described, so the describer never sees another.
 */
export async function withSavedLook<T>(
  look: Extract<SceneLook, { ok: true }>, dir: string, use: (path: string) => Promise<T>, keep?: (path: string) => Promise<unknown>,
): Promise<T> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${SAVED_PREFIX}${randomUUID()}${SAVED_SUFFIX}`);
  let written = false;
  try {
    await writeFile(path, look.image);
    written = true;
    return await use(path);
  } finally {
    if (written && keep) await keep(path).catch(() => undefined);
    // A file a child still holds (EBUSY/EPERM on Windows) must not replace use()'s result; the boot sweep takes it.
    await rm(path, { force: true }).catch(() => undefined);
  }
}

/** The boot sweep: removes any scene-look-*.jpg left in dir. Never throws; returns how many were removed (a stuck file is skipped). */
export async function clearSavedLooks(dir: string): Promise<number> {
  let names: string[];
  try { names = await readdir(dir); } catch { return 0; }
  const left = names.filter((n) => n.startsWith(SAVED_PREFIX) && n.endsWith(SAVED_SUFFIX));
  const done = await Promise.allSettled(left.map((n) => rm(join(dir, n), { force: true })));
  return done.filter((d) => d.status === 'fulfilled').length;
}
