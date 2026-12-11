/** EVERY writer under the knowledge root passes outside text through the one sanitizer (finding F-SEC-6): the stream
 *  summary and the viewer note. The memory analyst's two writers and their case (which held the events note) left with
 *  the analyst (brain topology S3); the Data Scientist's memory writes re-earn a case here when they land. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ViewerStore } from '../viewers/store.js';
import { readStreamSummary, writeStreamSummary } from '../../avatar/streamStats.js';

const LIVE = /`|\[\[|!\[\[|<\s*(iframe|script|%)|\$=|\bdv\./i;
const HOSTILE = 'Evil]] [[Index `$= dv.io.load("x")` <script>alert(1)</script> <% tp.exec() %> ![[secrets]]';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'nakama-mdsafe-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

/** A note's text outside the daemon's own "## Links" section and outside its frontmatter. */
const bodyOutsideLinks = (note: string) => note.replace(/^---[\s\S]*?\n---\n/, '').split('## Links')[0]!;

it('the viewer note: the heading name and the recent-topic line', async () => {
  const store = new ViewerStore({ viewersDir: join(root, 'viewers'), root });
  await store.touch({ id: 'x', ts: Date.now(), platform: 'twitch', username: 'evil', displayName: HOSTILE, message: HOSTILE } as never);
  const [file] = await readdir(join(root, 'viewers', 'twitch'));
  const note = await readFile(join(root, 'viewers', 'twitch', file!), 'utf8');
  expect(bodyOutsideLinks(note)).not.toMatch(LIVE);
});

it('the stream summary, in the root and in the legacy folder', async () => {
  for (const dir of [join(root, 'streams'), join(root, 'data', 'stream')]) {
    await writeStreamSummary(dir, `chat said ${HOSTILE}\n\`\`\`dataviewjs\ndv.paragraph(1)\n\`\`\``, new Date('2026-11-04T20:00:00Z'));
    expect(await readStreamSummary(dir), dir).not.toMatch(LIVE);
  }
});
