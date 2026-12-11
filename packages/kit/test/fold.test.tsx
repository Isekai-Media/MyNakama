/** The folding layout (test round 2026-11-23): the base card folds, cards stand in columns that close up, a group of
 *  tabs folds behind one button, a side panel folds to the edge, the persona's start-up is one flow, and the
 *  save-location chip. */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  Btn, Card, CardColumns, Collapsible, LocationChip, PAIRED_COLUMNS_FROM, SECTION_KEY_PREFIX, SidePanel, Tabs, columnsForWidth, pairedColumnsForWidth, personaFlow, type SectionStore,
} from '../src/index.ts';

const html = (node: ReactElement) => renderToStaticMarkup(node);
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
function memory(seed: Record<string, string> = {}): SectionStore & { data: Record<string, string> } {
  const data = { ...seed };
  return { data, getItem: (k) => (k in data ? data[k]! : null), setItem: (k, v) => { data[k] = v; } };
}
const detailsOf = (card: ReactElement<any>): ReactElement<any> => card.props.children as ReactElement<any>;

describe('the base card folds (F7: one collapsible base, inherited everywhere)', () => {
  it('folds by default with no prop asked for: its header is a summary, its body the rest of a details element', () => {
    const out = html(<Card title="Streams" subtitle="Every stream saved.">Body</Card>);
    expect(out).toMatch(/<section data-kit="card"[^>]*><details open=""/);
    expect(out).toMatch(/<summary[^>]*>.*<h2[^>]*>Streams<\/h2>.*<\/summary>/s);
    expect(out).toContain('data-kit="card-fold"');
    expect(out.indexOf('</summary>')).toBeLessThan(out.indexOf('Body'));
  });

  it('remembers how it was left under its id, and reads that the next time it is drawn', () => {
    const store = memory();
    const details = detailsOf(Card({ id: 'memory.streams', title: 'Streams', store }) as ReactElement<any>);
    expect(details.props.open).toBe(true);
    details.props.onToggle({ currentTarget: { open: false } });
    expect(store.data[`${SECTION_KEY_PREFIX}memory.streams`]).toBe('closed');
    expect(detailsOf(Card({ id: 'memory.streams', title: 'Streams', store }) as ReactElement<any>).props.open).toBe(false);
    // A card with no id folds too; it just does not remember.
    expect(detailsOf(Card({ title: 'Anything', store }) as ReactElement<any>).props.open).toBe(true);
  });

  it('hands its state to a screen that asks for it, and says a change once', () => {
    const onToggle = vi.fn();
    const store = memory();
    const closed = detailsOf(Card({ id: 'chat', title: 'Chat', open: false, onToggle, store }) as ReactElement<any>);
    expect(closed.props.open).toBe(false);
    closed.props.onToggle({ currentTarget: { open: false } }); // the element settling on what it was told
    expect(onToggle).not.toHaveBeenCalled();
    closed.props.onToggle({ currentTarget: { open: true } });
    expect(onToggle).toHaveBeenCalledWith(true);
    expect(store.data[`${SECTION_KEY_PREFIX}chat`]).toBe('open');
  });

  it('says its collapsed line in the header, hidden by the stylesheet while the card is open', () => {
    const out = html(<Card title="At a glance" collapsed={<i>3 of 3 connected</i>}>Body</Card>);
    expect(out).toMatch(/<summary.*data-kit="card-collapsed"[^>]*hidden[^>]*><i>3 of 3 connected<\/i>.*<\/summary>/s);
    expect(html(<Card title="At a glance">Body</Card>)).not.toContain('card-collapsed');
  });

  it('a press on a button in the header is the button\'s: the card does not fold', () => {
    const summary = (detailsOf(Card({ title: 'Voice', aside: <Btn>Test</Btn>, store: null }) as ReactElement<any>).props.children as ReactElement<any>[])[0]!;
    const button = { tagName: 'BUTTON' };
    const header = { contains: (n: unknown) => n === button };
    const press = (target: unknown) => {
      const e = { target, currentTarget: header, preventDefault: vi.fn() };
      summary.props.onClick(e);
      return e.preventDefault;
    };
    expect(press({ closest: () => button })).toHaveBeenCalledTimes(1);
    expect(press({ closest: () => null })).not.toHaveBeenCalled(); // the title, the icon, empty header: it folds
  });

  it('keeps the plain shell for a card that must not fold, and the loading body either way', () => {
    const plain = html(<Card title="Only card" collapsible={false}>Body</Card>);
    expect(plain).not.toContain('<details');
    expect(plain).toContain('<header');
    for (const out of [html(<Card title="Chat" loading />), html(<Card title="Chat" loading collapsible={false} />)]) {
      expect(out).toContain('aria-busy="true"');
      expect(out).toContain('aria-label="Loading"');
    }
  });

  it('takes the attention tone on its border for a card that waits on the person, and the plain line otherwise', () => {
    const plain = html(<Card title="Streams" collapsible={false}>Body</Card>);
    expect(plain).toContain('border-line');
    expect(plain).not.toContain('border-attention');
    expect(plain).not.toContain('data-tone');
    for (const out of [html(<Card title="A question" tone="attention" collapsible={false}>Body</Card>), html(<Card title="A question" tone="attention">Body</Card>)]) {
      expect(out).toContain('border-attention');
      expect(out).not.toContain('border-line');
      expect(out).toContain('data-tone="attention"');
      expect(out).toMatch(/rounded-card border border-attention bg-surface shadow-raised/);
    }
  });

  it('a section inside a card turns only its own arrow (the arrow reads its own details, never an ancestor\'s)', () => {
    const out = html(<Card title="What it remembers"><Collapsible id="notes.people" title="People" store={memory({ [`${SECTION_KEY_PREFIX}notes.people`]: 'closed' })}>Sam</Collapsible></Card>);
    expect(out).not.toMatch(/group-open:/);
    expect(count(out, /\[details\[open\]&gt;summary&gt;&amp;\]:rotate-90/g)).toBe(2);
    expect(count(out, /<details open=""/g)).toBe(1);
  });
});

describe('card columns (F6: a folded card lets the cards below move up)', () => {
  const cards = [<i key="a">a</i>, <i key="b">b</i>, <i key="c">c</i>, <i key="d">d</i>];
  const columns = (out: string) => out.split('data-kit="card-column"').slice(1).map((c) => (c.match(/<i>(\w)<\/i>/g) ?? []).map((m) => m[3]).join(''));

  it('deals the cards across columns that are each their own stack, in order', () => {
    expect(columns(html(<CardColumns columns={2}>{cards}</CardColumns>))).toEqual(['ac', 'bd']);
    expect(columns(html(<CardColumns columns={3}>{cards}</CardColumns>))).toEqual(['ad', 'b', 'c']);
    expect(columns(html(<CardColumns>{cards}</CardColumns>))).toEqual(['abcd']);
  });

  it('is never a grid of rows: each column stacks its own cards a gutter apart, top aligned', () => {
    const out = html(<CardColumns columns={2}>{cards}</CardColumns>);
    expect(out).toContain('data-columns="2"');
    expect(out).toMatch(/class="grid grid-cols-2 gap-gutter items-start/);
    expect(count(out, /class="flex flex-col gap-gutter min-w-0"/g)).toBe(2);
  });

  it('takes two columns from the xl width and three from 2xl', () => {
    expect([390, 1279, 1280, 1535, 1536, 2560].map(columnsForWidth)).toEqual([1, 1, 2, 2, 3, 3]);
  });

  it('a paired screen takes two columns from lg (where the NavRail goes to the side), never three', () => {
    expect(PAIRED_COLUMNS_FROM).toBe(1024);
    expect([390, 1023, 1024, 1600, 2560].map(pairedColumnsForWidth)).toEqual([1, 1, 2, 2, 2]);
  });

  it('two columns and an odd count: the last card spans the full row under the columns, which keep their stacks', () => {
    const odd = html(<CardColumns columns={2}>{cards.slice(0, 3)}</CardColumns>);
    expect(columns(odd.split('data-kit="card-span"')[0]!)).toEqual(['a', 'b']);
    expect(odd).toContain('data-kit="card-span"');
    expect(odd.split('data-kit="card-span"')[1]).toContain('<i>c</i>');
    const one = html(<CardColumns columns={2}>{cards.slice(0, 1)}</CardColumns>);
    expect(one).not.toContain('data-kit="card-column"');
    expect(one.split('data-kit="card-span"')[1]).toContain('<i>a</i>');
  });

  it('an even count, or one column, spans nothing', () => {
    expect(html(<CardColumns columns={2}>{cards.slice(0, 2)}</CardColumns>)).not.toContain('card-span');
    expect(columns(html(<CardColumns columns={2}>{cards.slice(0, 2)}</CardColumns>))).toEqual(['a', 'b']);
    expect(html(<CardColumns columns={1}>{cards.slice(0, 3)}</CardColumns>)).not.toContain('card-span');
  });
});

describe('a folded group of tabs (F4: the Brain first, the helpers behind one button)', () => {
  const items = [{ id: 'brain', label: 'Brain' }] as const;
  const helpers = [{ id: 'chat', label: 'Chat' }, { id: 'data', label: 'Data Scientist' }] as const;
  type Id = 'brain' | 'chat' | 'data';
  const row = (active: Id, open: boolean, onToggle = vi.fn(), onPick = vi.fn()) =>
    ({ el: Tabs<Id>({ label: 'CLIs', items, active, onPick, more: { label: 'Helpers', items: helpers, open, onToggle } }) as ReactElement<any>, onToggle, onPick });

  it('closed, shows the Brain and one button naming the group and how many it holds', () => {
    const out = html(row('brain', false).el);
    expect(count(out, /role="tab"/g)).toBe(1);
    expect(out).toMatch(/data-kit="tabs-more" aria-expanded="false"[^>]*>.*Helpers.*2<\/span><\/button>/s);
    expect(out).not.toContain('Data Scientist');
  });

  it('open, shows the group\'s tabs after the button, and the button folds them again', () => {
    const { el, onToggle } = row('brain', true);
    const out = html(el);
    expect(count(out, /role="tab"/g)).toBe(3);
    expect(out.indexOf('>Brain<')).toBeLessThan(out.indexOf('data-kit="tabs-more"'));
    expect(out.indexOf('data-kit="tabs-more"')).toBeLessThan(out.indexOf('>Chat<'));
    (el.props.children as ReactElement<any>[])[1]!.props.onClick();
    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it('never hides the selected tab: a group holding it shows, whatever the screen holds', () => {
    const out = html(row('data', false).el);
    expect(out).toMatch(/aria-selected="true"[^>]*>Data Scientist</);
    expect(out).toContain('aria-expanded="true"');
  });

  it('the arrow keys walk every tab on show, stepping over the button', () => {
    const { el, onPick } = row('brain', true);
    const children = el.props.children as ReactElement<any>[];
    const focus = vi.fn();
    const parent = { children: [{}, {}, { focus }, {}] }; // Brain, the button, Chat, Data Scientist
    children[0]!.props.onKeyDown({ key: 'ArrowRight', preventDefault: () => undefined, currentTarget: { parentElement: parent } });
    expect(onPick).toHaveBeenCalledWith('chat');
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('with no group, or an empty one, the row is as it always was', () => {
    const plain = html(<Tabs label="P" items={items} active="brain" onPick={() => undefined} />);
    expect(plain).not.toContain('tabs-more');
    expect(html(<Tabs label="P" items={items} active="brain" onPick={() => undefined} more={{ label: 'Helpers', items: [], open: true, onToggle: () => undefined }} />)).toBe(plain);
  });
});

describe('the side panel (F2: the lifecycle log folds to the right)', () => {
  it('open, is a column with its title, its count and a button that folds it', () => {
    const onToggle = vi.fn();
    const out = html(<SidePanel title="Lifecycle log" aside="3 events" open onToggle={onToggle}><i>rows</i></SidePanel>);
    for (const s of ['data-open="true"', '>Lifecycle log</h2>', '>3 events<', 'aria-label="Hide Lifecycle log"', '<i>rows</i>']) expect(out).toContain(s);
  });

  it('folded, is a slim strip holding only the button that brings it back, and draws none of its content', () => {
    const onToggle = vi.fn();
    const el = SidePanel({ title: 'Lifecycle log', open: false, onToggle, children: <i>rows</i> }) as ReactElement<any>;
    const out = html(el);
    expect(out).toContain('data-open="false"');
    expect(out).toContain('aria-label="Show Lifecycle log"');
    expect(out).not.toContain('<i>rows</i>');
    expect(out).not.toMatch(/\bw-90\b/);
    (el.props.children as ReactElement<any>).props.onClick();
    expect(onToggle).toHaveBeenCalledWith(true);
  });
});

describe('a persona\'s start-up as one flow (F1)', () => {
  const seats = (...steps: Array<'starting' | 'briefed' | 'ready' | 'silent' | null>) => steps.map((step) => ({ step }));
  const states = (s: ReturnType<typeof seats>, voice: Parameters<typeof personaFlow>[1]) => personaFlow(s, voice).map((x) => x.state);

  it('names three steps, Booting, Loading and Ready, for any number of CLIs', () => {
    for (const n of [1, 3, 6]) expect(personaFlow(seats(...Array(n).fill('ready')), 'spoke').map((s) => s.label)).toEqual(['Booting', 'Loading', 'Ready']);
  });

  it('boots until every CLI has its brief, loads until every one has checked in, and is Ready only when the voice is heard', () => {
    expect(states(seats('briefed', 'starting', null), 'waiting')).toEqual(['active', 'pending', 'pending']);
    expect(states(seats('ready', 'briefed', 'briefed'), 'waiting')).toEqual(['done', 'active', 'pending']);
    expect(states(seats('ready', 'ready', 'ready'), 'waiting')).toEqual(['done', 'done', 'active']);
    expect(states(seats('ready', 'ready', 'ready'), 'spoke')).toEqual(['done', 'done', 'done']);
    expect(states(seats('ready', 'ready'), 'off')).toEqual(['pending', 'pending', 'pending']);
  });
});

describe('the location chip (F8: where the data is saved, in the header)', () => {
  it('says the label, the place and whether it is the default, with the full line as its tooltip', () => {
    const out = html(<LocationChip label="Saved in" place="Documents › Nakama" tag="Default" tone="ok" title="512 KB · 1,204 rows" />);
    for (const s of ['data-kit="location-chip"', '>Saved in<', '>Documents › Nakama<', '>Default<', 'title="512 KB · 1,204 rows"', 'bg-ok']) expect(out).toContain(s);
    expect(out).toMatch(/^<span/);
  });

  it('is a button that opens the place when the screen can open it', () => {
    const onOpen = vi.fn();
    const el = LocationChip({ label: 'Saved in', place: 'D: › Notes', tag: 'Your folder', onOpen }) as ReactElement<any>;
    expect(el.type).toBe('button');
    el.props.onClick();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
