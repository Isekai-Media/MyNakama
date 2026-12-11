/**
 * The ONE path builder under the knowledge root (the Nakama Knowledge Root contract, rules 2-4; review 7a, 7b). A path
 * segment is a constant folder name, the platform enum, or a `Name` that only `dateName`, `idName` / `viewerId` or
 * `slugName` produce. No string from viewers, events, chat or a model's output ever forms a segment: such data reaches a
 * path only as the hashed input of `idName`. Every segment matches `SEGMENT` and is never a Windows device name, and a
 * write path is checked on the REAL folders, so a link or junction inside the root can never lead out of it.
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { DEVICE_NAME, slugify } from '../../core/slugify.js';

declare const NAME: unique symbol;
/** A file or folder name the daemon derived from a fixed rule; a plain string does not typecheck as one. */
export type Name = string & { readonly [NAME]: true };

/** Every segment's shape: lowercase alphanumerics and hyphens, at most 64, starting with an alphanumeric. */
export const SEGMENT = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** The one device-name rule (core/slugify.ts), re-exported for the builder's callers. */
export { DEVICE_NAME };

/** The folders under the root (the contract's layout). */
export const KNOWLEDGE_FOLDERS = ['personas', 'streams', 'viewers', 'events', 'log', 'you', 'people', 'games', 'topics', 'health', 'work'] as const;
type KnowledgeFolder = (typeof KNOWLEDGE_FOLDERS)[number];

/** The memory database: one file, by this name, directly under the root. */
export const MEMORY_DB_FILE = 'nakama-memory.db';
export const memoryDbPath = (root: string): string => join(root, MEMORY_DB_FILE);

/** The platforms a viewer can come from; anything else is `other`. */
export const PLATFORMS = ['twitch', 'youtube', 'kick', 'tiktok', 'other'] as const;
export type Platform = (typeof PLATFORMS)[number];

const SLUG_MAX = 60;
const VIEWER_KEY_MAX = 64;
const ID_HEX = 16;

export function platformName(raw: unknown): Platform {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return (PLATFORMS as readonly string[]).includes(v) ? (v as Platform) : 'other';
}

/** The daemon clock's date (UTC, as the daily log has always used). */
export function dateName(at: Date): Name {
  return at.toISOString().slice(0, 10) as Name;
}

/** `<prefix>-<first 16 hex of sha256(parts joined by NUL)>`: outside data reaches a path only through this hash. */
export function idName(prefix: 'v' | 'n', ...parts: string[]): Name {
  return `${prefix}-${createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, ID_HEX)}` as Name;
}

/** A generated stream page (memory R4): `streams/<the stream's start date>-stream-<its own number>.md`. Written on request, never read back. */
export const streamPageRel = (startedAt: Date, index: number): string => knowledgeRel(['streams'], `${dateName(startedAt)}-stream-${Math.floor(index)}` as Name);

/** A viewer's one note: keyed on its platform and its stable key (the user id, else the username), case-folded. */
export function viewerId(platform: Platform, key: string): Name {
  return idName('v', platform, key.trim().toLowerCase());
}

/** A viewer's stable key: the platform's user id when there is one (usernames change, ids don't), else the username.
 *  It is only ever HASHED into a path (`viewerId`); the viewer store and the analyst share it, so both write one note. */
export function viewerKeyOf(username: string | undefined, userId?: string): string {
  return slugify(userId || username || '', { maxLength: VIEWER_KEY_MAX });
}

/** The relative path of a viewer's one note: `viewers/<platform enum>/<viewerId>.md`. */
export function viewerNotePath(platform: unknown, username: string | undefined, userId?: string): string {
  const p = platformName(platform);
  return knowledgeRel(['viewers', p], viewerId(p, viewerKeyOf(username, userId)));
}

/** A slug of an OWNER-authored field only (a persona id, a title the streamer typed): never outside text. */
export function slugName(ownerText: string): Name {
  return slugify(ownerText, { maxLength: SLUG_MAX }) as Name;
}

type Segment = KnowledgeFolder | Platform | Name;

function checkSegment(seg: string, folderFirst: boolean): void {
  if (folderFirst && !(KNOWLEDGE_FOLDERS as readonly string[]).includes(seg)) throw new Error(`not a knowledge folder: ${seg}`);
  if (!SEGMENT.test(seg)) throw new Error(`not a knowledge path segment: ${JSON.stringify(seg)}`);
  if (DEVICE_NAME.test(seg)) throw new Error(`a device name is never a knowledge path segment: ${seg}`);
}

/** The relative path of a note: `<folder>/<…segments>/<name>.md`, every part checked. */
export function knowledgeRel(folders: readonly Segment[], name: Name): string {
  if (folders.length === 0) throw new Error('a knowledge note needs a folder');
  folders.forEach((seg, i) => checkSegment(seg, i === 0));
  checkSegment(name, false);
  return [...folders, `${name}.md`].join('/');
}

/** The absolute path of a note under `root` (lexical; use `knowledgeWritePath` before writing). */
export function knowledgeFile(root: string, folders: readonly Segment[], name: Name): string {
  return join(root, ...knowledgeRel(folders, name).split('/'));
}

/** True when `child` is strictly inside `parent` (both already real paths). */
export function isInside(parent: string, child: string): boolean {
  const r = relative(parent, child);
  return r !== '' && !r.startsWith('..') && !isAbsolute(r);
}

function outside(path: string): Error {
  return Object.assign(new Error(`outside the knowledge root: ${path}`), { code: 'KNOWLEDGE_OUTSIDE' });
}

/**
 * Make the folders of a relative note path under `root`, one level at a time and never through a link (an existing
 * link or junction is refused before anything is created), then compare the REAL parent folder with the real root.
 * Returns the absolute path to write. Every writer under the root calls this before each write (7b).
 */
export async function ensureWritable(root: string, rel: string): Promise<string> {
  const parts = rel.split('/');
  const realRoot = await realpath(root);
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    const info = await lstat(dir).catch(() => null);
    if (info?.isSymbolicLink()) throw outside(dir);
    if (!info) await mkdir(dir);
    else if (!info.isDirectory()) throw outside(dir);
  }
  const realParent = await realpath(dir);
  if (realParent !== realRoot && !isInside(realRoot, realParent)) throw outside(dir);
  return join(root, ...parts);
}

/** `knowledgeFile`, made safe to write: the folders exist and the real parent is inside the real root. */
export async function knowledgeWritePath(root: string, folders: readonly Segment[], name: Name): Promise<string> {
  return ensureWritable(root, knowledgeRel(folders, name));
}
