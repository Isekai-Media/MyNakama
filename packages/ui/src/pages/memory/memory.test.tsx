/** The Memory section (memory slice E): one label, saved lines drawn as plain text, the test and hidden tags, a poll
 *  that stops when the page is hidden, and the Streamer section's link into it. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import { NAV } from '../../lib/nav.ts';
import type { RecordLine, RecordStatus } from '../../api/record.ts';
import { MEMORY_PATH, MEMORY_ROUTE, MEMORY_SECTION_LABEL } from './label.ts';
import { MEMORY_POLL_MS, pollWhileVisible, type VisibilitySource } from './poll.ts';
import { LocationChip } from '@nakama/kit';
import { saveLocation } from '../../adapters/memoryTimeline.ts';
import { displayPlace } from '../../lib/displayPath.ts';
import { LinesTimeline } from './MemoryLines.tsx';
import { shownLine } from './ViewersTab.tsx';
import { VIEWERS_PAGE } from '../../api/record.ts';
import { MemoryPage } from './MemoryPage.tsx';
import { MemoryLink, MEMORY_LINK_TEXT } from './MemoryLink.tsx';
import { HIDDEN_TAG, KIND_LABEL, TEST_TAG, headerText, mergeFresh } from './memoryView.ts';
import { STREAMER_PANELS } from '../streamer/panels.ts';
import { AiPanel } from '../streamer/panels/AiPanel.tsx';

const here = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const line = (over: Partial<RecordLine> = {}): RecordLine => ({
  id: 1, session: 1, sessionStartedAt: 1000, ts: 2000, kind: 'chat', who: 'Sam', platform: 'twitch', viewer: 1, test: false, hidden: false, text: 'hello', ...over,
});

it('the label is one constant: the nav entry, the page title and this test read it', () => {
  expect(MEMORY_SECTION_LABEL).toBe('Memory');
  expect(NAV).toContainEqual(expect.objectContaining({ to: MEMORY_PATH, label: MEMORY_SECTION_LABEL }));
  expect(renderToStaticMarkup(<MemoryRouter><MemoryPage /></MemoryRouter>)).toContain(`<h1 class="text-page-title text-ink">${MEMORY_SECTION_LABEL}</h1>`);
  // No second spelling of the label in the section, the nav or the app's routes.
  for (const file of [here('../../lib/nav.ts'), here('./MemoryPage.tsx'), here('./MemoryLink.tsx')]) {
    expect(readFileSync(file, 'utf8'), file).not.toMatch(/['"`>]Memory['"`<]/);
  }
  expect(readFileSync(here('../../App.tsx'), 'utf8')).toContain('<Route path={MEMORY_ROUTE} element={<MemoryPage />} />');
  expect(MEMORY_PATH).toBe(`/${MEMORY_ROUTE}`);
});

// Overnight J: Streams reads Sessions, and Viewers shows only once streamer is set up (a fresh profile is a desktop
// user; `memoryTextRules.test.tsx` pins both sides).
it('the page has a Sessions tab, and shows the Memories notes as a third; Viewers waits for streamer', () => {
  const html = renderToStaticMarkup(<MemoryRouter><MemoryPage /></MemoryRouter>);
  expect(html).toContain('>Sessions<');
  expect(html).not.toContain('>Viewers<');
  expect(html).toContain('>Second brain<');
});

it('viewer text with markup and a link is drawn as plain text: no element, no link', () => {
  const text = '<b>bold</b> <a href="https://x.example">click</a> https://x.example [l](javascript:alert(1)) <img src=x onerror=alert(1)>';
  const html = renderToStaticMarkup(<LinesTimeline label="t" rows={[line({ text, who: '<i>Sam</i>' })]} showDate={false} />);
  expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;');
  expect(html).toContain('&lt;i&gt;Sam&lt;/i&gt;');
  expect(html).not.toMatch(/<(b|i|a|img)[\s>]/);
  expect(html).not.toMatch(/<[a-z][^>]*\s(href|src|on\w+)=/); // no attribute was made from the text
  // And nothing in the section can draw markup or build a link from a line.
  const dir = here('./');
  for (const file of readdirSync(dir).filter((f) => !f.includes('.test.'))) {
    const source = readFileSync(`${dir}/${file}`, 'utf8');
    expect(source, file).not.toContain('dangerouslySetInnerHTML');
    expect(source, file).not.toContain('innerHTML');
    if (file !== 'MemoryLink.tsx') expect(source, file).not.toMatch(/<a[\s>]|href=/);
  }
});

it('each line shows its time, who, its kind and its words', () => {
  const rows = (['mic', 'chat', 'mention', 'event', 'reply'] as const).map((kind, i) => line({ id: i + 1, kind, who: `who${i}`, text: `text${i}` }));
  const html = renderToStaticMarkup(<LinesTimeline label="t" rows={rows} showDate={false} />);
  for (const [i, kind] of (['mic', 'chat', 'mention', 'event', 'reply'] as const).entries()) {
    expect(html).toContain(`>${KIND_LABEL[kind]}<`);
    expect(html).toContain(`who${i}`);
    expect(html).toContain(`text${i}`);
  }
  expect(KIND_LABEL.reply).toBe('companion reply');
  expect(html).toContain('<time');
});

it('a test line carries the test tag; a hidden line carries the hidden tag and no words until the opt-in', () => {
  const html = renderToStaticMarkup(<LinesTimeline label="t" showDate={false} rows={[
    line({ id: 1, test: true, text: 'a test line' }),
    line({ id: 2, hidden: true, text: '', who: '' }),
    line({ id: 3, text: 'plain' }),
  ]} />);
  expect(html.split(`>${TEST_TAG}<`)).toHaveLength(2);
  expect(html.split(`>${HIDDEN_TAG}<`)).toHaveLength(2);
  expect(TEST_TAG).toBe('test');
  expect(HIDDEN_TAG).toBe('hidden');
  // With the opt-in the route sends the words, and the tag stays.
  const shown = renderToStaticMarkup(<LinesTimeline label="t" showDate={false} rows={[line({ id: 2, hidden: true, text: 'the hidden words' })]} />);
  expect(shown).toContain('the hidden words');
  expect(shown).toContain(`>${HIDDEN_TAG}<`);
});

it('the header line names the file, its size, its rows, the last save and the lines waiting', () => {
  const status: RecordStatus = { on: true, path: 'C:\\Nakama\\nakama-memory.db', bytes: 48_300, rows: 12, lastSavedAt: 1_700_000_000_000, waiting: 3, failed: 0, dropped: 0, state: 'ok' };
  const text = headerText(status, { nakamaFolder: 'C:\\Nakama' });
  expect(text).toContain('Nakama folder › nakama-memory.db');
  expect(headerText(status)).toContain('nakama-memory.db · ');
  expect(text).toContain('47.2 KB');
  expect(text).toContain('12 rows');
  expect(text).toContain('3 lines waiting');
  expect(text).toContain(new Date(1_700_000_000_000).toLocaleString());
  expect(headerText({ on: false })).toMatch(/not running/);
});

// 2026-11-23 (test round F8): "that is important info so that should be moved to the top … so the user knows
// where the default path is saved … and of course it should be updated if the user changes it".
it('the save-location chip sits in the header, says the folder and default or chosen, and never shows the home folder', () => {
  // A home folder built from parts: no real name is written here.
  const user = ['m', 'o', 'r', 'r', 'o', 'w'].join('');
  const home = ['C:', 'Users', user].join('\\');
  const nakamaFolder = `${home}\\Documents\\Nakama`;
  const dataDir = `${home}\\.nakama`;
  const status: RecordStatus = { on: true, path: `${nakamaFolder}\\nakama-memory.db`, bytes: 1024, rows: 3, lastSavedAt: 1_700_000_000_000, waiting: 0, failed: 0, dropped: 0, state: 'ok', location: 'folder' };
  const chip = (folder: Parameters<typeof saveLocation>[0], s: RecordStatus | null = status, failed = false) =>
    renderToStaticMarkup(<LocationChip {...saveLocation(folder, s, failed, displayPlace)} title={s ? headerText(s, { nakamaFolder, dataDir }) : undefined} />);
  const standard = chip({ root: nakamaFolder, isDefault: true });
  for (const shown of ['>Saved in<', '>Documents › Nakama<', '>Default<', 'bg-ok', 'Nakama folder › nakama-memory.db', '3 rows']) expect(standard, shown).toContain(shown);
  // The person's own folder says so, and a path outside any home folder is said in full.
  const own = chip({ root: 'D:\\Stream\\Notes', isDefault: false });
  for (const shown of ['>D: › Stream › Notes<', '>Your folder<']) expect(own, shown).toContain(shown);
  expect(chip({ root: `${dataDir}\\knowledge`, isDefault: false, fallback: true })).toContain('>Fallback folder<');
  // Before the folder has answered, and when the read failed: no place is guessed.
  expect(chip(null, null)).toContain('>…<');
  expect(chip(null, null, true)).toContain('>not known<');
  for (const html of [standard, own, chip({ root: home, isDefault: false }), chip({ root: `${dataDir}\\knowledge`, isDefault: false, fallback: true })]) {
    for (const part of [home, user, 'Users']) expect(html, part).not.toContain(part);
  }
  expect(chip({ root: home, isDefault: false })).toContain('>your folder<');
  expect(displayPlace('/home/' + user + '/notes/nakama')).toBe('notes › nakama');
  // The page puts it in its header, before the bell, and no card under the lists says it a second time.
  const page = renderToStaticMarkup(<MemoryRouter><MemoryPage /></MemoryRouter>);
  expect(page.indexOf('data-kit="location-chip"')).toBeGreaterThan(-1);
  expect(page.indexOf('data-kit="location-chip"')).toBeLessThan(page.indexOf('data-kit="notification-bell"'));
  expect(page).not.toContain('Saved on this computer');
  for (const file of ['./StreamsTab.tsx', './ViewersTab.tsx', './MemoryLines.tsx']) expect(readFileSync(here(file), 'utf8'), file).not.toMatch(/StoreCard|Saved on this computer/);
});

// 2026-11-23 (test round F9): fifty at a time, the list folds in its card, and the search asks the whole store.
it('the Viewers list is read fifty at a time, folds inside its card, and finds a name among everyone saved', () => {
  expect(VIEWERS_PAGE).toBe(50);
  expect(shownLine(50, true)).toBe('50 shown, more to load');
  expect(shownLine(7, false)).toBe('7 shown');
  const src = readFileSync(here('./ViewersTab.tsx'), 'utf8');
  expect(src).toContain('getRecordViewers({ platform: picked, before: last?.id, q: name, limit: VIEWERS_PAGE }');
  expect(src).toMatch(/<Collapsible id="memory\.viewers\.list"/);
  expect(src).toContain('among everyone saved');
});

// 2026-11-23 (test round F7): every section card is the one base card, with an id its fold is remembered under.
it('every card of the section folds and is remembered under its own id', () => {
  const ids = ['./StreamsTab.tsx', './ViewersTab.tsx', './NotesTab.tsx', './MemoriesCard.tsx', '../notebook/NotebookPanel.tsx']
    .flatMap((file) => { const src = readFileSync(here(file), 'utf8'); expect(src.match(/<Card(?![A-Za-z])(?![^>]*\bid=)/g) ?? [], file).toEqual([]); return [...src.matchAll(/<(?:Card|LinesCard)\s+id="([^"]+)"/g)].map((m) => m[1]); });
  expect([...new Set(ids)].sort()).toEqual(['memory.notebook.files', 'memory.notebook.note', 'memory.notes.memories', 'memory.notes.reading', 'memory.stream-lines', 'memory.streams', 'memory.viewer-lines', 'memory.viewers']);
});

it('fresh rows join an open list only once its end is reached, and never twice', () => {
  const loaded = [line({ id: 1 }), line({ id: 2 })];
  const fresh = [line({ id: 2 }), line({ id: 3 }), line({ id: 4, session: 9 })];
  expect(mergeFresh(loaded, fresh, { atEnd: true, belongs: (r) => r.session === 1 }).map((r) => r.id)).toEqual([1, 2, 3]);
  expect(mergeFresh(loaded, fresh, { atEnd: false, belongs: (r) => r.session === 1 }).map((r) => r.id)).toEqual([1, 2]);
  expect(mergeFresh(loaded, fresh, { atEnd: true, belongs: (r) => r.session === 1, newestFirst: true }).map((r) => r.id)).toEqual([3, 1, 2]);
});

function fakeDoc(): VisibilitySource & { set(state: string): void } {
  const listeners = new Set<() => void>();
  return {
    visibilityState: 'visible',
    addEventListener: (_t, fn) => { listeners.add(fn); },
    removeEventListener: (_t, fn) => { listeners.delete(fn); },
    set(state) { this.visibilityState = state; for (const fn of [...listeners]) fn(); },
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('the poll asks every two seconds while the page is visible, stops when it is hidden, and starts again when it is back', async () => {
  expect(MEMORY_POLL_MS).toBe(2000);
  const doc = fakeDoc();
  const tick = vi.fn(async () => {});
  const stop = pollWhileVisible(doc, tick);
  await vi.advanceTimersByTimeAsync(MEMORY_POLL_MS * 3);
  expect(tick).toHaveBeenCalledTimes(3);
  doc.set('hidden');
  await vi.advanceTimersByTimeAsync(MEMORY_POLL_MS * 10);
  expect(tick).toHaveBeenCalledTimes(3); // nothing while hidden
  expect(vi.getTimerCount()).toBe(0); // and no timer left waiting
  doc.set('visible');
  await vi.advanceTimersByTimeAsync(0);
  expect(tick).toHaveBeenCalledTimes(4); // back: it asks at once
  await vi.advanceTimersByTimeAsync(MEMORY_POLL_MS);
  expect(tick).toHaveBeenCalledTimes(5);
  stop();
  await vi.advanceTimersByTimeAsync(MEMORY_POLL_MS * 5);
  expect(tick).toHaveBeenCalledTimes(5);
  expect(vi.getTimerCount()).toBe(0);
});

it('a failed read does not end the poll, and a slow one is never doubled', async () => {
  const doc = fakeDoc();
  let release: () => void = () => {};
  const tick = vi.fn()
    .mockRejectedValueOnce(new Error('daemon away'))
    .mockImplementationOnce(() => new Promise<void>((r) => { release = r; }))
    .mockResolvedValue(undefined);
  const stop = pollWhileVisible(doc, tick);
  await vi.advanceTimersByTimeAsync(MEMORY_POLL_MS * 2);
  expect(tick).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(MEMORY_POLL_MS * 4); // the second read is still out
  expect(tick).toHaveBeenCalledTimes(2);
  release();
  await vi.advanceTimersByTimeAsync(MEMORY_POLL_MS);
  expect(tick).toHaveBeenCalledTimes(3);
  stop();
});

it('the Streamer section links into Memory from the AI group, and every card is still there', () => {
  // AI is a group inside At a glance, and read-aloud sits behind the Events gear.
  expect(STREAMER_PANELS.map((p) => p.id)).toEqual(['streamer.glance', 'streamer.overlays', 'streamer.chat', 'streamer.events']); // the one-scroll Overview leads with the glance
  const link = renderToStaticMarkup(<MemoryLink />);
  expect(link).toContain(`href="${MEMORY_PATH}"`);
  expect(link).toContain(MEMORY_LINK_TEXT);
  expect(MEMORY_LINK_TEXT).toContain(MEMORY_SECTION_LABEL);
  const card = renderToStaticMarkup(<AiPanel />);
  expect(card).toContain(`href="${MEMORY_PATH}"`);
  expect(card).toContain('Voice'); // the AI group names its voice above the link
});

it("a viewer's lines show each session's date", () => {
  const html = renderToStaticMarkup(<LinesTimeline label="t" showDate rows={[line({ sessionStartedAt: 1_700_000_000_000 }), line({ id: 2, session: null, sessionStartedAt: null })]} />);
  expect(html).toContain(new Date(1_700_000_000_000).toLocaleDateString());
  expect(html).toContain('no session');
});
