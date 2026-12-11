/** The KR1 wiring: the daemon opens the knowledge root BEFORE the memory
 *  store opens, every store writes under it, and the server registers the knowledge routes. A source pin: the daemon's
 *  composition root (index.ts) has no boot harness, so the order is read from the file itself. */
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const index = src('../../index.ts');
const http = src('../http.ts');
const at = (text: string, needle: string) => {
  const i = text.indexOf(needle);
  expect(i, needle).toBeGreaterThan(-1);
  return i;
};

it('the root is opened before the memory store is built and opened', () => {
  const opened = at(index, 'openKnowledgeRoot({ settings: settingsStore, dataDir: settings.dataDir })');
  expect(opened).toBeLessThan(at(index, 'new MemoryStore(settings.dataDir, memoryIndex, { root: knowledge.notes, shown: { prefix: NOTEBOOK_FOLDER, root: knowledge.notebook } })'));
  expect(opened).toBeLessThan(at(index, "boot.time('memory.open'"));
});

it('the viewers and the stream notes live under the root, read through a function', () => {
  // CHANGED ON PURPOSE: the notes live in the Nakama folder's memories/notes
  // (`knowledge.notes`), the companion's notebook in memories/notebook; the memory file stays in the folder itself.
  at(index, "const viewersDir = () => join(knowledge.notes(), 'viewers');");
  at(index, 'new ViewerStore({ viewersDir, root: knowledge.notes })');
  at(index, "const streamDir = () => join(knowledge.notes(), 'streams');");
  at(index, 'const brainNotesRoot = (): string => knowledge.notebook();');
  at(index, 'memoryFilePath(settingsStore.get(), settings.dataDir, knowledge.root())');
  at(index, 'writeStreamPage({ reader: recording.reader, root: knowledge.notes(), sessionIndex, userName: normalizeUserName(settingsStore.get().userName) })');
  expect(index).not.toContain("join(knowledge.root(), '");
  // CHANGED ON PURPOSE: the summary is a row in the memory store; index.ts no longer reads or writes
  // a summary file. These two lines used to pin `readStreamSummary(streamDir())` and `writeStreamSummary(streamDir(), `.
  expect(index).not.toContain('readStreamSummary(');
  expect(index).not.toContain('writeStreamSummary(');
  at(index, 'recording?.saveSummary(');
  expect(index).not.toContain("join(settings.dataDir, 'stream')");
  expect(index).not.toContain("join(settings.dataDir, 'viewers')");
});

it('the server gets the knowledge deps and registers GET /api/knowledge beside the memory routes', () => {
  at(index, 'knowledge: { holder: knowledge, settings: settingsStore, memory },');
  at(http, "import { knowledgeRoutes, type KnowledgeRouteDeps } from './routes/knowledge.js';");
  at(http, 'knowledge?: KnowledgeRouteDeps;');
  expect(at(http, 'if (opts.knowledge) await knowledgeRoutes(app, opts.knowledge);'))
    .toBeGreaterThan(at(http, 'if (opts.memory) await memoryRoutes(app, opts.memory);'));
});
