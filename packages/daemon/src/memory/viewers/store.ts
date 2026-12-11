import { readFile, mkdir } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { ensureWritable, platformName, viewerId, viewerKeyOf } from '../knowledge/paths.js';
import { markdownSafe } from '../knowledge/markdownSafe.js';
import matter from 'gray-matter';
import { atomicWriteFile } from '../../core/atomicWrite.js';
import { logger } from '../../core/logger.js';
import type { ChatEvent } from '../../stream/chat/types.js';
import { forgeriesIn, sanitizeChatInput, type Forgery } from '../../stream/chat/promptGuard.js';
import { fencedData, VIEWER_MEMORY_TAG } from '../../cli/pty/inject.js';
import type { ViewerFrontmatter, ViewerRecord } from './types.js';

/**
 * Lazy per-viewer markdown store. Each platform/user gets one file at
 * `<root>/viewers/<platform>/<viewer-id>.md` (the Nakama Knowledge Root contract): `<platform>` is the daemon's enum
 * (anything else is `other`), `<viewer-id>` is `viewerId(platform, viewerKey)`, a hash, so no viewer or event string
 * ever forms a path segment; the display name lives in the frontmatter (`display`, `aliases`). The store never preloads
 * — on each chat event we do one disk read for THAT viewer only, so this
 * scales to millions of lifetime viewers while keeping memory flat.
 *
 * v1 shape per BUILD §9:
 *   ---
 *   id: twitch_userid
 *   platform: twitch
 *   username: animefan42
 *   display: AnimeFan42
 *   first_seen: 2026-04-12T20:14:00Z
 *   last_seen: 2026-05-27T22:30:11Z
 *   visits_total: 47
 *   tags: [regular, anime-fan]
 *   ---
 *
 *   # AnimeFan42
 *
 *   ## Known facts (auto-extracted)
 *   - …
 *
 *   ## Recent topics
 *   - 2026-05-27: asked about Frieren ending
 *
 *   ## Notes for the agent
 *   - …
 *
 * Phase 5.5 only bumps the frontmatter counters and appends to "Recent
 * topics" — the "Known facts" / "Notes" sections are agent-editable
 * surfaces we leave alone for now. Phase 8 will add the
 * "summarise-and-promote-to-known-facts" background loop.
 */
const RECENT_TOPICS_HEADER = '## Recent topics';
const KNOWN_FACTS_HEADER = '## Known facts (auto-extracted)';
const NOTES_HEADER = '## Notes for the agent';
const MAX_RECENT_TOPICS_LINES = 20;
const MAX_TOPIC_CHARS = 140;

interface ViewerStoreDeps {
  /** `<root>/viewers/` (a function: the root can change during a session). */
  viewersDir: string | (() => string);
  /** The knowledge root: when given, every write is checked on the REAL folders under it (memory/knowledge/paths.ts). */
  root?: string | (() => string);
}

/** The viewers folder's name under the knowledge root. */
const VIEWERS_FOLDER = 'viewers';
const valueOf = (v: string | (() => string)): string => (typeof v === 'function' ? v() : v);

export class ViewerStore {
  constructor(private deps: ViewerStoreDeps) {}

  /**
   * Read a viewer record. Returns null when no file exists yet — caller
   * decides whether to seed one.
   */
  async read(platform: string, username: string, userId?: string): Promise<ViewerRecord | null> {
    const path = this.path(platform, viewerKey(username, userId));
    try {
      const raw = await readFile(path, 'utf-8');
      const parsed = matter(raw);
      return {
        frontmatter: parsed.data as ViewerFrontmatter,
        body: parsed.content,
        path,
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      logger.warn({ err, path }, 'viewer read failed');
      return null;
    }
  }

  /**
   * Touch a viewer record from a chat event: bumps counters, appends a
   * "Recent topics" line, atomic-writes. Returns the post-touch record.
   */
  async touch(chat: ChatEvent): Promise<ViewerRecord> {
    const key = viewerKey(chat.username, chat.userId);
    const platform = platformName(chat.platform);
    const path = this.path(platform, key);
    const now = new Date(chat.ts).toISOString();
    const existing = await this.read(platform, chat.username, chat.userId);

    if (!existing) {
      const display = sanitizeChatInput(chat.displayName, undefined, { name: true });
      const fm: ViewerFrontmatter = {
        id: `${platform}_${key}`,
        type: 'viewer',
        category: 'people',
        platform,
        viewer_id: key,
        username: sanitizeChatInput(chat.username, undefined, { name: true }),
        display,
        aliases: [display],
        first_seen: now,
        last_seen: now,
        visits_total: 1,
      };
      const body = freshBody(chat, now);
      const record: ViewerRecord = { frontmatter: fm, body, path };
      await this.persist(record);
      return record;
    }

    existing.frontmatter.display = sanitizeChatInput(
      chat.displayName || existing.frontmatter.display, undefined, { name: true },
    );
    existing.frontmatter.username = sanitizeChatInput(chat.username, undefined, { name: true });
    existing.frontmatter.last_seen = now;
    existing.frontmatter.visits_total = (existing.frontmatter.visits_total ?? 0) + 1;
    existing.body = appendRecentTopic(existing.body, chat, now);
    await this.persist(existing);
    return existing;
  }

  private async persist(record: ViewerRecord): Promise<void> {
    const md = matter.stringify(record.body, record.frontmatter);
    const root = this.deps.root === undefined ? null : valueOf(this.deps.root);
    if (root && relative(root, valueOf(this.deps.viewersDir)) === VIEWERS_FOLDER) {
      // Under the knowledge root: the real folders are checked on every write (a junction never leads out).
      await atomicWriteFile(await ensureWritable(root, relative(root, record.path).split(sep).join('/')), md);
      return;
    }
    await mkdir(dirname(record.path), { recursive: true });
    await atomicWriteFile(record.path, md);
  }

  private path(platform: string, key: string): string {
    // The platform is always the enum. Under the knowledge root the file name is a hash (memory/knowledge/paths.ts); in the
    // app-private legacy folder (no root wired yet) it keeps the old slug key, so existing records are still found.
    const p = platformName(platform);
    const file = this.deps.root === undefined ? key : viewerId(p, key);
    return join(valueOf(this.deps.viewersDir), p, `${file}.md`);
  }
}

/** The shared viewer key (memory/knowledge/paths.ts): the user id, else the username; only ever hashed into a path. */
const viewerKey = viewerKeyOf;

function freshBody(chat: ChatEvent, ts: string): string {
  return [
    // Outside text in a body is data to the notes app (memory/knowledge/markdownSafe.ts): the name and the line both.
    `# ${markdownSafe(sanitizeChatInput(chat.displayName, undefined, { name: true }))}`,
    '',
    KNOWN_FACTS_HEADER,
    '- _(facts the agent has learned — agent-editable)_',
    '',
    RECENT_TOPICS_HEADER,
    `- ${ts.slice(0, 10)}: ${markdownSafe(sanitizeChatInput(chat.message)).slice(0, MAX_TOPIC_CHARS)}`,
    '',
    NOTES_HEADER,
    '- _(agent-editable notes about how to address this viewer)_',
    '',
  ].join('\n');
}

function appendRecentTopic(body: string, chat: ChatEvent, ts: string): string {
  const line = `- ${ts.slice(0, 10)}: ${markdownSafe(sanitizeChatInput(chat.message)).slice(0, MAX_TOPIC_CHARS)}`;
  const headerIdx = body.indexOf(RECENT_TOPICS_HEADER);
  if (headerIdx === -1) {
    // Recent topics section is missing — append the header + line at the end.
    return body.replace(/\s+$/, '') + `\n\n${RECENT_TOPICS_HEADER}\n${line}\n`;
  }
  // Insert the new line right after the header. Cap section size.
  const after = body.indexOf('\n', headerIdx);
  const insertAt = after === -1 ? body.length : after + 1;
  const before = body.slice(0, insertAt);
  let tail = body.slice(insertAt);

  // Cap "Recent topics" to MAX_RECENT_TOPICS_LINES — find the section's end
  // (next `##` header or end of file) and trim if over.
  const nextHeaderRelative = tail.search(/\n## /);
  const sectionEnd = nextHeaderRelative === -1 ? tail.length : nextHeaderRelative;
  const section = tail.slice(0, sectionEnd);
  const rest = tail.slice(sectionEnd);

  const lines = section
    .split('\n')
    .filter((l) => l.startsWith('- ') || l.trim().length === 0);
  const withNew = [line, ...lines.filter((l) => l.startsWith('- '))].slice(0, MAX_RECENT_TOPICS_LINES);
  const rebuiltSection = withNew.join('\n') + '\n';
  tail = rebuiltSection + rest;

  return before + tail;
}

/** The whole viewer-memory block, header and fence tags included, never grows past this (it was about 6,500). */
export const VIEWER_MEMORY_MAX_CHARS = 1_200;
/** One line of the block (a label and one remembered item) is cut to this after it is escaped. */
const VIEWER_ITEM_MAX_CHARS = 200;
/** How many items of each section may be replayed. */
const KNOWN_ITEMS = 5;
const RECENT_ITEMS = 5;
const NOTE_ITEMS = 3;
/** Nakama's own header, outside the fence. No text from a note can reach it: the sanitizer defangs it in data. */
const VIEWER_HEADER = '[viewer]';

export interface ViewerMemory {
  /** The header and the fenced block, ready for `formatChatPrompt`'s `viewerMemory`. */
  block: string;
  /** What the saved note tried to forge for this persona; made inert in `block`, named here for the log. */
  forgeries: Forgery[];
}

/**
 * What Nakama remembers about a viewer, as a prompt reads it: Nakama's header, then one fenced block
 * (`<untrusted_viewer_memory>`) holding every byte that comes from the note, one remembered item per line. Each
 * line goes through the shared fenced builder (cli/pty/inject.ts `fencedData`): cleaned and defanged with THIS
 * persona's markers, the fence characters escaped, cut to `VIEWER_ITEM_MAX_CHARS`. So it is built per persona,
 * never once for all of them, and it treats a record already on disk (or edited by hand) like a new one.
 *
 * Bounded: at most a few items per section and `VIEWER_MEMORY_MAX_CHARS` in all. The newest item of each section
 * goes in first, then the next newest of each, so a long section never crowds out the others and old items are the
 * ones left out. Recent topics are newest-first on disk; known facts and notes are appended, so newest-last.
 *
 * Returns null when the viewer has no record yet, so a first-time viewer's prompt carries no block.
 */
export function viewerMemory(record: ViewerRecord | null, markers?: { open?: string; close?: string; skip?: string }): ViewerMemory | null {
  if (!record) return null;
  const fm = record.frontmatter;
  const known = extractBulletSection(record.body, KNOWN_FACTS_HEADER).slice(-KNOWN_ITEMS).reverse();
  const recent = extractBulletSection(record.body, RECENT_TOPICS_HEADER).slice(0, RECENT_ITEMS);
  const notes = extractBulletSection(record.body, NOTES_HEADER).slice(-NOTE_ITEMS).reverse();
  const display = String(fm.display ?? ''), platform = String(fm.platform ?? '');

  const lines = [`viewer: ${display} (${platform}, visits: ${Number(fm.visits_total) || 0})`];
  for (let i = 0; i < Math.max(known.length, recent.length, notes.length); i++) {
    if (recent[i] !== undefined) lines.push(`recent: ${recent[i]}`);
    if (notes[i] !== undefined) lines.push(`notes: ${notes[i]}`);
    if (known[i] !== undefined) lines.push(`known: ${known[i]}`);
  }
  const forgeries = new Set<Forgery>();
  for (const text of [display, platform, ...known, ...recent, ...notes]) for (const found of forgeriesIn(text, markers)) forgeries.add(found);

  const block = `${VIEWER_HEADER}\n${fencedData({
    tag: VIEWER_MEMORY_TAG, lines, markers,
    maxChars: VIEWER_MEMORY_MAX_CHARS - VIEWER_HEADER.length - 1, maxLineChars: VIEWER_ITEM_MAX_CHARS,
  })}`;
  return { block, forgeries: FORGERY_ORDER.filter((kind) => forgeries.has(kind)) };
}
const FORGERY_ORDER: readonly Forgery[] = ['marker', 'viewer_header', 'fence_tag'];

/** The viewer-memory block alone (see `viewerMemory`), or null for a viewer with no record. */
export function formatViewerContext(record: ViewerRecord | null, markers?: { open?: string; close?: string; skip?: string }): string | null {
  return viewerMemory(record, markers)?.block ?? null;
}

/** A section's bullets as they are on disk (the placeholder line left out). Nothing here is cleaned: every reader
 *  passes them through the fenced builder. */
function extractBulletSection(body: string, header: string): string[] {
  // Match complete heading lines, never a heading quoted inside a name or topic.
  const lines = body.split(/\r?\n/);
  const idx = lines.findIndex((line) => line === header);
  if (idx === -1) return [];
  const after = lines.slice(idx + 1);
  const nextHeader = after.findIndex((line) => line.startsWith('## '));
  return (nextHeader === -1 ? after : after.slice(0, nextHeader))
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim())
    .filter((l) => l && !l.startsWith('_('));
}
