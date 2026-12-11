/**
 * The Memory section on the kit's one set of text rules, Sessions
 * instead of Streams, the speakers told apart, Viewers by platform (shown only once streamer is set up), the Second
 * Brain's General card readable, and a note read as Markdown in the Second Brain and the Notebook.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import { getRecordViewers, type RecordPage, type RecordViewer } from '../../api/record.ts';
import { MemoryRouter } from 'react-router-dom';
import { NoteMarkdown } from '../notebook/NoteMarkdown.tsx';
import { MemoryPage, TABS, memoryTabs } from './MemoryPage.tsx';
import { LinesTimeline } from './MemoryLines.tsx';
import { StreamsTab } from './StreamsTab.tsx';
import { PLATFORM_LABEL, platformsWithViewers } from './ViewersTab.tsx';

const src = (file: string) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8');
/** What a person reads on a rendered piece: its text, with the markup gone. */
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
afterEach(() => { vi.unstubAllGlobals(); });

describe('Streams becomes Sessions', () => {
  it('the first tab reads Sessions; its id, and every stored key under it, keep their meaning', () => {
    expect(TABS.map((t) => t.label)).toEqual(['Sessions', 'Viewers', 'Second brain', 'Notebook']);
    expect(TABS.map((t) => t.id)).toEqual(['streams', 'viewers', 'notes', 'notebook']);
    expect(src('./StreamsTab.tsx')).toContain('id="memory.streams"');
    expect(src('./StreamsTab.tsx')).toContain('id="memory.stream-lines"');
  });

  it('the Sessions tab and the page header say session, never stream', () => {
    const tab = words(renderToStaticMarkup(<StreamsTab fresh={[]} detail={false} />));
    expect(tab).toContain('Sessions');
    expect(tab).not.toMatch(/\bstreams?\b/i);
    const page = words(renderToStaticMarkup(<MemoryRouter><MemoryPage /></MemoryRouter>));
    expect(page).not.toMatch(/\bstreams?\b/i);
    for (const file of ['./StreamsTab.tsx', './memoryView.ts', './StreamPage.tsx', './ViewersTab.tsx']) {
      // Every quoted word a person reads: no "stream" left in it.
      const quoted = [...src(file).matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`|>([^<>{}\n]+)</g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? '');
      const said = quoted.filter((q) => /\s/.test(q) && !/^[\w./-]+$/.test(q) && !q.includes('memory.'));
      expect(said.filter((q) => /\bstreams?\b/i.test(q)), file).toEqual([]);
    }
  });
});

describe('who said it', () => {
  it('the companion and the person are drawn in the two speaker colours', () => {
    const at = Date.parse('2026-12-06T19:01:00Z');
    const base = { session: 1, sessionStartedAt: at, ts: at, platform: 'twitch', viewer: 1, test: false, hidden: false } as const;
    const html = renderToStaticMarkup(<LinesTimeline label="t" showDate={false} rows={[
      { ...base, id: 1, kind: 'chat', who: 'Sam', text: 'hi' },
      { ...base, id: 2, kind: 'reply', who: 'tovar', text: 'hello Sam', viewer: null },
    ]} />);
    expect(html).toContain('text-speaker-person');
    expect(html).toContain('text-speaker-companion');
  });
});

describe('Viewers by platform', () => {
  const viewer = (platform: string): RecordViewer => ({ id: 1, platform, username: 'sam', displayName: 'Sam', firstSeen: 1, lastSeen: 2, lineCount: 1, sessionCount: 1, role: 'viewer', linkStrikes: 0 });

  it('the Viewers tab shows only once streamer is set up', () => {
    expect(memoryTabs(false).map((t) => t.id)).toEqual(['streams', 'notes', 'notebook']);
    expect(memoryTabs(true).map((t) => t.id)).toEqual(['streams', 'viewers', 'notes', 'notebook']);
    expect(src('./MemoryPage.tsx')).toContain('useStreamerFacts()');
  });

  it('the platforms that have viewers come first, in a fixed order, each named as a person reads it', async () => {
    const asked: string[] = [];
    const read = async (platform: string): Promise<RecordPage<RecordViewer>> => {
      asked.push(platform);
      return { rows: platform === 'youtube' || platform === 'twitch' ? [viewer(platform)] : [], more: false };
    };
    expect(await platformsWithViewers(read)).toEqual(['twitch', 'youtube']);
    expect(asked.sort()).toEqual(['kick', 'twitch', 'unknown', 'youtube']);
    expect(PLATFORM_LABEL).toMatchObject({ twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', unknown: 'Other' });
  });

  it('one platform\'s viewers are read through the viewers route, so a name shows once in a list', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ rows: [], more: false }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await getRecordViewers({ platform: 'youtube', q: 'sam', limit: 1 });
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/record/viewers?platform=youtube&q=sam&limit=1');
    const tab = src('./ViewersTab.tsx');
    expect(tab).not.toContain('Most recent');
    expect(tab).toMatch(/getRecordViewers\(\{ platform: picked, before: last\?\.id, q: name, limit: VIEWERS_PAGE \}/);
  });
});

describe('the Second Brain\'s General card on the text rules', () => {
  const card = src('./GeneralCard.tsx');
  it('each level has its own rule: section headers, then sub-headers, then body; hints and code apart', () => {
    for (const rule of ['type-section', 'type-subheader', 'type-body', 'type-hint', 'type-code']) expect(card, rule).toContain(rule);
    // No piece of text names a size, weight or colour of its own beside the rules (an error keeps the action ink).
    expect(card.split('\n').filter((l) => !l.includes('role="alert"')).join('\n')).not.toMatch(/className="[^"]*\btext-(caption|body|card-title|section|ink|ink-muted)\b/);
    expect(card).not.toMatch(/font-mono|font-medium/);
  });
  it('a child sits indented under its parent, and the spacing is even', () => {
    expect(card.match(/pl-4/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(card).not.toContain('gap-1');
  });
  it('the words themselves are not changed; "Where it lives" left for the Memories card', () => {
    for (const label of ['CORE_TITLE', 'CORE_SUBTITLE', 'MAP_TITLE', 'MAP_SUBTITLE', 'How the Brain and its helpers talk', 'The notebook\'s rules']) expect(card).toContain(label);
    expect(card).not.toMatch(/WHERE_|displayPlace|OPEN_FOLDER/);
  });
});

describe('a note read as Markdown', () => {
  const NOTE = ['---', 'type: note', '---', '# Zelda', '', '## Bosses', '', 'I like the **water** temple, and `hookshot`.', '', '### Order', '', '- Forest', '- Fire', '', '```', 'SKILL ask_chat WORDS', '```'].join('\n');
  it('the title in its own colour, then headers louder than their children, body, lists and one code style', () => {
    const html = renderToStaticMarkup(<NoteMarkdown text={NOTE} ext="md" />);
    expect(html).toMatch(/<h2 class="type-page-title"[^>]*>Zelda<\/h2>/);
    expect(html).toMatch(/<h3 class="type-section"[^>]*>Bosses<\/h3>/);
    expect(html).toMatch(/<h4 class="type-subheader"[^>]*>Order<\/h4>/);
    expect(html).toMatch(/<p class="type-body[^"]*">I like/);
    expect(html).toMatch(/<code class="type-code">hookshot<\/code>/);
    expect(html).toMatch(/<pre class="type-code[^"]*">SKILL ask_chat WORDS<\/pre>/);
    expect(html).toMatch(/<li class="type-body">/);
    expect(html).toMatch(/<p class="type-hint">type: note<\/p>/);
  });
  it('the Second Brain reads a note with the same reader as the Notebook', () => {
    const notes = src('./NotesTab.tsx');
    expect(notes).toContain('<NoteMarkdown text={open.body} ext="md" />');
    expect(notes).not.toContain('noteBlocks(');
  });
});
