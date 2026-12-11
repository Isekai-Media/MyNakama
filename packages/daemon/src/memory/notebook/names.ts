/**
 * The notebook's safe-name rule (§ D1, security § 1). The brain names folders and files, never the extension;
 * a path is `/`-separated and relative to `<dataDir>/notebook`. This is pure: it parses a string and touches no disk,
 * so a refused name can never create anything. `path.ts` is the one caller that turns a folded name into a disk path.
 */
import { DEVICE_NAME } from '../../core/slugify.js';

/** The whole path, as given, before any folding. */
export const NOTEBOOK_PATH_MAX = 120;
/** Segments below the root, the file included. */
export const NOTEBOOK_DEPTH_MAX = 4;
/** One segment after the case-fold: an ASCII letter or digit first, then letters, digits, space, `_` or `-`, 40 at most. */
export const NOTE_SEGMENT = /^[a-z0-9][a-z0-9 _-]{0,39}$/;
/** Windows reserves these with any extension; the shared rule lacks COM0 and LPT0. */
const DEVICE_ZERO = /^(com0|lpt0)$/i;
/** `\`, `:`, NUL and every control character are refused before anything else. */
const FORBIDDEN = /[\\:\u0000-\u001f\u007f]/;
const SPACES = / {2,}/g;

/** One segment folded and checked; null when it breaks the rule. */
export function foldSegment(raw: string): string | null {
  if (raw === '' || raw === '.' || raw === '..') return null;
  const seg = raw.replace(/[A-Z]/g, (c) => c.toLowerCase()).replace(SPACES, ' ');
  if (seg.endsWith(' ') || !NOTE_SEGMENT.test(seg)) return null;
  if (DEVICE_NAME.test(seg) || DEVICE_ZERO.test(seg)) return null;
  return seg;
}

/**
 * A brain- or owner-named path, folded (`Games/Zelda` → `games/zelda`), or null when it breaks the rule. A folder
 * path (`list_notes`) may be '' for the root and holds at most one segment fewer, since a file must fit inside it.
 */
export function foldNotePath(raw: unknown, opts: { folder?: boolean } = {}): string | null {
  if (typeof raw !== 'string' || raw.length > NOTEBOOK_PATH_MAX || FORBIDDEN.test(raw)) return null;
  if (raw === '') return opts.folder ? '' : null;
  const parts = raw.split('/');
  if (parts.length > (opts.folder ? NOTEBOOK_DEPTH_MAX - 1 : NOTEBOOK_DEPTH_MAX)) return null;
  const folded: string[] = [];
  for (const part of parts) {
    const seg = foldSegment(part);
    if (seg === null) return null;
    folded.push(seg);
  }
  return folded.join('/');
}

/** The extensions a notebook file may have. The voice only ever makes `.md`; a `.txt` comes from the app. */
const NOTE_EXTS = ['md', 'txt'] as const;
export type NoteExt = (typeof NOTE_EXTS)[number];

/** A file name on disk as a listed note: its folded stem and extension, or null when it is not a note. */
export function noteFileName(name: string): { stem: string; ext: NoteExt } | null {
  const m = /^(.*)\.(md|txt)$/i.exec(name);
  if (!m) return null;
  const stem = foldSegment(m[1]!);
  return stem === null ? null : { stem, ext: m[2]!.toLowerCase() as NoteExt };
}
