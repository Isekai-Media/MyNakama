/**
 * A stream's transcript as a Markdown page, written on request from the Memory section. It is made
 * from the memory file's rows each time and replaces the page from the request before: never appended, safe to
 * delete, and only ever written. Nothing in Nakama opens it again, so it never reaches a prompt.
 *
 * Every word from a row (a name, a line) goes through the one `markdownSafe`, and sits in the middle of a line this
 * file starts, so a viewer's text cannot open a heading, a list, a frontmatter block or a link to another note.
 * A hidden line is listed without its words or its name.
 */
import { ensureWritable, streamPageRel } from '../knowledge/paths.js';
import { markdownSafe } from '../knowledge/markdownSafe.js';
import { atomicWriteFile } from '../../core/atomicWrite.js';
import { recordLine, type RecordLine, type RecordLineKind } from './lines.js';
import type { Cursor, MemoryReader } from './reader.js';

/** The most lines one page holds; a longer stream's page says where it was cut. */
const PAGE_LINES_MAX = 100_000;
/** What a hidden line's place says. */
export const HIDDEN_LINE = 'a hidden line';
const KIND: Record<RecordLineKind, string> = { mic: 'mic', chat: 'chat', mention: 'mention', event: 'event', reply: 'companion reply' };

const clock = (ms: number): string => new Date(ms).toISOString().slice(11, 19);

function row(l: RecordLine): string {
  const kind = `${KIND[l.kind]}${l.test ? ', test' : ''}`;
  if (l.hidden) return `- ${clock(l.ts)} (${kind}): ${HIDDEN_LINE}`;
  return `- ${clock(l.ts)} **${markdownSafe(l.who)}** (${kind}): ${markdownSafe(l.text)}`;
}

export interface StreamPage {
  /** The page's path under the knowledge root, and on disk. */
  rel: string;
  path: string;
  lines: number;
}

/** Write (or write again) one stream's page under `root`. Null when there is no stream with that number. `userName`:
 *  the name the user asked to be called, or null (their lines then say `STREAMER_NAME`). */
export async function writeStreamPage(o: { reader: MemoryReader; root: string; sessionIndex: number; now?: () => Date; userName?: string | null }): Promise<StreamPage | null> {
  const session = o.reader.sessionByIndex(o.sessionIndex);
  if (!session) return null;
  const rows: string[] = [];
  let cut = false;
  // A page of rows at a time: the engine's calls are synchronous, so nothing here asks for all of it at once.
  for (let after: Cursor | undefined; ;) {
    const page = o.reader.sessionEntries(session.id, { after });
    for (const e of page) rows.push(row(recordLine(e, false, o.userName ?? null)));
    const last = page.at(-1);
    if (!last || rows.length >= PAGE_LINES_MAX) { cut = !!last && rows.length >= PAGE_LINES_MAX; break; }
    after = { ts: last.ts, id: last.id };
  }
  const started = new Date(session.startedAt);
  const made = (o.now ?? (() => new Date()))().toISOString();
  const text = [
    '---',
    'type: stream-transcript',
    `started: ${started.toISOString()}`,
    `generated: ${made}`,
    '---',
    '',
    `# Stream ${started.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    '',
    `_Written by Nakama from its memory file on ${made}. Times are UTC. This page is safe to delete: it is made again on request, and Nakama never reads it._`,
    '',
    ...rows,
    ...(cut ? ['', `_Cut at ${PAGE_LINES_MAX} lines; the rest is in the Memory section._`] : []),
    '',
  ].join('\n');
  const rel = streamPageRel(started, session.index);
  const path = await ensureWritable(o.root, rel);
  await atomicWriteFile(path, text);
  return { rel, path, lines: rows.length };
}
