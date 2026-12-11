/**
 * What Nakama remembers about a viewer, read from the memory file:
 * the viewer's row, their last five lines, and the lines the streamer's old note held about them. It is shaped as
 * the record `memory/viewers/store.ts` `viewerMemory` already fences, so the `[viewer]` block is built by the same code,
 * with the same bounds, defanging and security pins as before. Everything here is saved text: it reaches a prompt
 * only through that fence.
 *
 * Also the one-time copy of the old viewer notes: first seen, visit count, and the "known facts" and "notes"
 * lines. The notes are read, never written.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import matter from 'gray-matter';
import type { ChatEvent } from '../../stream/chat/types.js';
import { sanitizeChatInput } from '../../stream/chat/promptGuard.js';
import { PLATFORMS } from '../knowledge/paths.js';
import { logger } from '../../core/logger.js';
import type { ViewerRecord } from '../viewers/types.js';
import { viewerDbKey, type LegacyViewerNote, type MemoryDb } from './store.js';

/** How many of the viewer's lines the block may replay. */
const VIEWER_RECALL_LINES = 5;
/** One replayed chat line is cut to this before it is fenced (the note's old bound). */
const LINE_MAX_CHARS = 140;
/** The old note's lines kept per section (the newest), and each one's length. */
const NOTE_LINES_MAX = 20;
export const NOTE_LINE_MAX_CHARS = 200;
/** The note's section headings, as `memory/viewers/store.ts` reads them. */
const RECENT_TOPICS_HEADER = '## Recent topics';
const KNOWN_FACTS_HEADER = '## Known facts (auto-extracted)';
const NOTES_HEADER = '## Notes for the agent';

/** Saved text as one bullet: a line break would let it start a line of its own, so it is folded. */
const oneLine = (text: string, max: number): string => sanitizeChatInput(text).replace(/[\r\n]+/g, ' ').slice(0, max);

/** The viewer's record as the fence reads it, or null for a first-time viewer or a test line. */
export function viewerRecall(db: MemoryDb, chat: ChatEvent): ViewerRecord | null {
  if (chat.test) return null;
  const key = viewerDbKey(chat);
  const found = db.viewerWithRecent(chat.platform, key, VIEWER_RECALL_LINES);
  if (!found) return null;
  const { viewer, lines } = found;
  const section = (header: string, items: readonly string[]): string => `${header}\n${items.map((i) => `- ${i}`).join('\n')}\n`;
  // The streamer's lines are appended on disk, so newest last, as `viewerMemory` expects; chat lines are newest first.
  const body = [
    section(KNOWN_FACTS_HEADER, (viewer.notes?.known ?? []).map((t) => oneLine(t, NOTE_LINE_MAX_CHARS))),
    section(RECENT_TOPICS_HEADER, lines.map((l) => `${new Date(l.ts).toISOString().slice(0, 10)}: ${oneLine(l.text, LINE_MAX_CHARS)}`)),
    section(NOTES_HEADER, (viewer.notes?.notes ?? []).map((t) => oneLine(t, NOTE_LINE_MAX_CHARS))),
  ].join('\n');
  return {
    frontmatter: {
      id: `${viewer.platform}_${viewer.id}`, type: 'viewer', category: 'people', platform: viewer.platform, viewer_id: String(viewer.id),
      username: viewer.username, display: viewer.displayName,
      first_seen: new Date(viewer.firstSeen).toISOString(), last_seen: new Date(viewer.lastSeen).toISOString(), visits_total: viewer.lineCount,
    },
    body,
    // Nakama's own row id: the dispatcher keys its "already logged" set on this, never on viewer text.
    path: `memory:viewer/${viewer.id}`,
  };
}

/** A section's bullets as they are in a note (the placeholder line left out), newest last. */
function bullets(body: string, header: string): string[] {
  const lines = body.split(/\r?\n/);
  const at = lines.findIndex((l) => l === header);
  if (at === -1) return [];
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  return (end === -1 ? rest : rest.slice(0, end))
    .map((l) => l.trim()).filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim()).filter((l) => l && !l.startsWith('_('))
    .slice(-NOTE_LINES_MAX).map((l) => l.replace(/\s+/g, ' ').slice(0, NOTE_LINE_MAX_CHARS));
}

interface ViewerNotesCopy {
  /** Notes copied (0 when the copy has already run). */
  viewers: number;
  /** "Known facts" lines copied, and "notes" lines copied. Their source is unknown: streamer or model. */
  known: number;
  notes: number;
}

/**
 * Copy the viewer notes already on disk, once: first seen, visit count, and the note's own "known facts" and
 * "notes" lines (the newest `NOTE_LINES_MAX` of each, each cut to `NOTE_LINE_MAX_CHARS`). A streamer's line cannot
 * be told from one a model wrote, so every copied line is marked source unknown. The notes are read, never written.
 * Folders are Nakama's own platform names and files are listed, so no text inside a note ever forms a path.
 */
export async function importViewerNotes(db: MemoryDb, viewersDir: string): Promise<ViewerNotesCopy> {
  const none: ViewerNotesCopy = { viewers: 0, known: 0, notes: 0 };
  if (db.viewerNotesImported()) return none;
  const rows: LegacyViewerNote[] = [];
  for (const platform of PLATFORMS) {
    const folder = join(viewersDir, platform);
    const files = await readdir(folder).catch(() => [] as string[]);
    for (const file of files) {
      if (!file.endsWith('.md')) continue;
      try {
        const parsed = matter(await readFile(join(folder, file), 'utf-8'));
        const fm = parsed.data as Record<string, unknown>;
        const firstSeen = Date.parse(String(fm.first_seen)), lastSeen = Date.parse(String(fm.last_seen));
        // The old key: only ever used to find this note for the viewer it belongs to, never as that viewer's identity.
        const key = typeof fm.viewer_id === 'string' && fm.viewer_id ? fm.viewer_id : typeof fm.id === 'string' ? fm.id.replace(`${platform}_`, '') : '';
        const visits = Number(fm.visits_total);
        if (!key || !Number.isFinite(firstSeen) || !Number.isInteger(visits) || visits < 0 || typeof fm.username !== 'string') continue;
        const known = bullets(parsed.content, KNOWN_FACTS_HEADER), notes = bullets(parsed.content, NOTES_HEADER);
        rows.push({
          platform: platform === 'other' ? 'unknown' : platform, key, username: fm.username,
          displayName: typeof fm.display === 'string' && fm.display ? fm.display : fm.username,
          firstSeen, lastSeen: Number.isFinite(lastSeen) ? lastSeen : firstSeen, lines: visits,
          notes: known.length || notes.length ? { known, notes, source: 'unknown' } : null,
        });
      } catch {
        // A note that cannot be read is left where it is and skipped.
      }
    }
  }
  const copied = db.importViewers(rows);
  if (copied === 0) return none;
  const copy: ViewerNotesCopy = {
    viewers: copied,
    known: rows.reduce((n, r) => n + (r.notes?.known.length ?? 0), 0),
    notes: rows.reduce((n, r) => n + (r.notes?.notes.length ?? 0), 0),
  };
  logger.info(copy, 'viewer notes copied into the memory file: first seen, visits, and their known-facts and notes lines (source unknown)');
  return copy;
}

/**
 * THE VIEWER OPINION: which viewers the record knows does
 * the streamer's own mic sentence name? Code decides, never the model. A name is the viewer's username or display name,
 * on any platform, said as one to three whole words (a login heard as words, "dragon fan 99", is joined back: with no
 * space and with `_`). A word shorter than `VIEWER_NAME_MIN_CHARS`, or one of the few words every sentence carries, names
 * nobody. At most `VIEWER_NAMED_MAX` rows, the most talkative first. Only the sentence's words are bound values: no
 * text forms a query. Test lines make no viewer row, so a test viewer is never found.
 */
const VIEWER_NAME_MIN_CHARS = 3;
/** The longest name, in heard words. */
const VIEWER_NAME_MAX_WORDS = 3;
/** Viewer rows one sentence may name (one name on two platforms is two rows). */
const VIEWER_NAMED_MAX = 3;
/** The words of the sentence that are read (the mic's own cap is longer; a name is asked near the front). */
const VIEWER_NAME_SENTENCE_WORDS = 60;
/** Words a sentence carries anyway: a viewer called one of them is not named by it. */
const EVERYDAY_WORDS: ReadonlySet<string> = new Set([
  'the', 'and', 'you', 'your', 'what', 'who', 'how', 'why', 'think', 'about', 'that', 'this', 'with', 'have', 'for',
  'are', 'was', 'were', 'not', 'yes', 'hey', 'tell', 'know', 'chat', 'viewer', 'viewers', 'guy', 'him', 'her', 'them',
  'they', 'say', 'said', 'does', 'did', 'can', 'any', 'all', 'just', 'like', 'okay', 'well', 'one', 'some', 'there',
  'here', 'from', 'stream', 'today', 'again', 'been', 'his', 'she', 'its', 'our', 'out', 'now', 'see', 'get',
]);

/** A viewer row as the opinion reads it: Nakama's own counts and the stored role and strikes (never a badge). */
export interface NamedViewer {
  id: number; platform: string; username: string; displayName: string;
  firstSeen: number; lastSeen: number; lineCount: number; sessionCount: number; linkStrikes: number; role: 'viewer' | 'moderator';
}

/** Every one-to-three word window of the sentence, as a name could be written: spaced, joined, and joined by `_`. */
export function nameCandidates(sentence: string): string[] {
  const words = (sentence.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).slice(0, VIEWER_NAME_SENTENCE_WORDS);
  const out = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= VIEWER_NAME_MAX_WORDS && i + n <= words.length; n++) {
      const w = words.slice(i, i + n);
      if (w.every((x) => EVERYDAY_WORDS.has(x))) continue; // "hey you" names nobody
      for (const name of n === 1 ? [w[0]!] : [w.join(' '), w.join(''), w.join('_')]) {
        if (name.length >= VIEWER_NAME_MIN_CHARS && !EVERYDAY_WORDS.has(name)) out.add(name);
      }
    }
  }
  return [...out];
}

/** The viewer rows the sentence names, or none. A read that throws names nobody. */
export function viewersNamed(db: MemoryDb, sentence: string): NamedViewer[] {
  const names = nameCandidates(sentence ?? '');
  if (!names.length) return [];
  const marks = names.map(() => '?').join(', ');
  try {
    return db.db.all<{ id: number; platform: string; username: string; display_name: string; first_seen: number; last_seen: number; line_count: number; session_count: number; link_strikes: number; role: string }>(
      `SELECT id, platform, username, display_name, first_seen, last_seen, line_count, session_count, link_strikes, role FROM viewers
       WHERE lower(username) IN (${marks}) OR lower(display_name) IN (${marks}) ORDER BY line_count DESC, id LIMIT ?`,
      ...names, ...names, VIEWER_NAMED_MAX).map((r) => ({
      id: r.id, platform: r.platform, username: r.username, displayName: r.display_name, firstSeen: r.first_seen, lastSeen: r.last_seen,
      lineCount: r.line_count, sessionCount: r.session_count, linkStrikes: r.link_strikes, role: r.role === 'moderator' ? 'moderator' : 'viewer',
    }));
  } catch (err) {
    logger.warn({ err: String(err) }, 'viewer opinion: the record could not be read for a named viewer');
    return [];
  }
}
