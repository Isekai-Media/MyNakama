/** The form controls Settings is built from, the row that opens a panel, and the nav that fits a phone. */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DataTable, DotMap, ListRow, NavRail, Select, TabBar, Tabs, TextField, tabId, tabPanelId } from '../src/index.ts';

/** The first element of `type` inside a rendered tree (components are called as functions here). */
function find(node: unknown, type: string): ReactElement<any> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const n of node) { const hit = find(n, type); if (hit) return hit; }
    return null;
  }
  const el = node as ReactElement<any>;
  if (el.type === type) return el;
  return find(el.props?.children, type);
}

describe('the text field', () => {
  it('shows its label, its value and its hint; the label names the box', () => {
    const html = renderToStaticMarkup(<TextField label="Notes folder" value="Nakama folder" onChange={() => undefined} hint="Where the notes go." mono />);
    expect(html).toMatch(/^<label/);
    for (const s of ['>Notes folder<', 'value="Nakama folder"', '>Where the notes go.<', 'font-mono', 'data-kit="text-field"']) expect(html).toContain(s);
  });

  it('an error replaces the hint, is announced, and marks the box invalid', () => {
    const html = renderToStaticMarkup(<TextField label="Folder" value="x" onChange={() => undefined} hint="hint words" error="Not on this computer." />);
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Not on this computer.');
    expect(html).not.toContain('hint words');
  });

  it('a hidden label still names the box; a number keeps its range; multiline is a text area', () => {
    const html = renderToStaticMarkup(<TextField label="Longest message" hideLabel type="number" min={1} max={2000} value="300" onChange={() => undefined} />);
    expect(html).toContain('aria-label="Longest message"');
    expect(html).not.toContain('>Longest message<');
    expect(html).toContain('type="number"');
    expect(html).toContain('min="1"');
    expect(renderToStaticMarkup(<TextField label="Page" multiline value="# hi" onChange={() => undefined} />)).toContain('<textarea');
  });

  it('typing reports each change; Enter and leaving the box commit the value, other keys do not', () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    const input = find(TextField({ label: 'Folder', value: 'D:/notes', onChange, onCommit }), 'input')!;
    input.props.onChange({ target: { value: 'D:/notes2' } });
    expect(onChange).toHaveBeenCalledWith('D:/notes2');
    const box = { value: 'D:/notes' };
    input.props.onKeyDown({ key: 'a', currentTarget: box });
    expect(onCommit).not.toHaveBeenCalled();
    input.props.onKeyDown({ key: 'Enter', currentTarget: box });
    input.props.onBlur({ currentTarget: box });
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit).toHaveBeenLastCalledWith('D:/notes', box);
  });

  it('without a value the box keeps its own draft, and the commit hands back the box to correct', () => {
    const onCommit = vi.fn((v: string, b: { value: string }) => { b.value = String(Math.min(Number(v), 24)); });
    const input = find(TextField({ label: 'Limit', type: 'number', defaultValue: '10', onCommit }), 'input')!;
    expect(input.props.value).toBeUndefined();
    expect(input.props.defaultValue).toBe('10');
    const box = { value: '9999' };
    input.props.onBlur({ currentTarget: box });
    expect(box.value).toBe('24');
  });
});

describe('the select', () => {
  const choices = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }] as const;

  it('shows its label and every choice, with the one in use picked', () => {
    const html = renderToStaticMarkup(<Select label="Monitor" value="b" choices={choices} onChange={() => undefined} />);
    for (const s of ['>Monitor<', '>Alpha<', '>Beta<', 'data-kit="select"']) expect(html).toContain(s);
    expect(html).toMatch(/<option value="b" selected="">Beta/);
  });

  it('a choice not known yet picks nothing and says so; a disabled one says why', () => {
    const html = renderToStaticMarkup(<Select label="Monitor" value={null} placeholder="Waiting for Nakama" choices={choices} onChange={() => undefined} disabled hint="Turn on desktop mode first." />);
    expect(html).toContain('Waiting for Nakama');
    expect(html).toContain('disabled=""');
    expect(html).toContain('title="Turn on desktop mode first."');
  });

  it('a pick reports the choice id', () => {
    const onChange = vi.fn();
    find(Select({ label: 'Monitor', value: 'a', choices, onChange }), 'select')!.props.onChange({ target: { value: 'b' } });
    expect(onChange).toHaveBeenCalledWith('b');
  });
});

describe('a list row that opens', () => {
  it('is one press with a chevron, and drops a stray action', () => {
    const onOpen = vi.fn();
    const html = renderToStaticMarkup(<ListRow icon="settings" title="Safety" detail="Who may talk." onOpen={onOpen} action={<b>x</b>} />);
    expect(html).toContain('<button type="button"');
    expect(html).not.toContain('<b>x</b>');
    const top = (ListRow({ icon: 'settings', title: 'Safety', onOpen }) as ReactElement<any>).props.children[0] as ReactElement<any>;
    find((top.type as (p: unknown) => unknown)(top.props), 'button')!.props.onClick();
    expect(onOpen).toHaveBeenCalledOnce();
    expect(renderToStaticMarkup(<ListRow icon="settings" title="Plain" />)).not.toContain('<button');
  });
});

describe('the nav rail on a phone', () => {
  it('every item keeps its label as its name when only its icon shows', () => {
    const items = [{ id: 'overview', label: 'Overview', icon: 'home' }, { id: 'settings', label: 'Settings', icon: 'settings' }] as const;
    const html = renderToStaticMarkup(<NavRail items={items} active="overview" />);
    expect(html).toContain('aria-label="Overview"');
    expect(html).toContain('aria-label="Settings"');
    expect(html).toContain('hidden sm:flex'); // the wordmark steps aside on a phone, so the six items fit
  });
});

describe('the tab bar', () => {
  const items = [{ id: 'general', label: 'General', href: '/settings' }, { id: 'desktop', label: 'Desktop', href: '/settings/desktop' }];

  it('every tab is a link to its address, and the one in use is marked', () => {
    const html = renderToStaticMarkup(<TabBar label="Settings sections" items={items} active="desktop" />);
    expect(html).toContain('aria-label="Settings sections"');
    expect(html).toContain('href="/settings"');
    expect(html).toContain('href="/settings/desktop" aria-current="page"');
    expect(html.match(/aria-current/g)).toHaveLength(1);
  });

  it('a press is handed to onPick with its id', () => {
    const onPick = vi.fn();
    const nav = TabBar({ label: 'S', items, active: 'general', onPick }) as ReactElement<any>;
    const event = { preventDefault: vi.fn() };
    (nav.props.children as ReactElement<any>[])[1]!.props.onClick(event);
    expect(onPick).toHaveBeenCalledWith('desktop', event);
  });
});

describe('the in-place tabs', () => {
  const items = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta', title: 'The second' }, { id: 'c', label: 'Gamma' }] as const;

  it('one tab is selected and focusable, each is a tab of a labelled tablist, and a title is its tooltip', () => {
    const html = renderToStaticMarkup(<Tabs label="Panels" items={items} active="b" onPick={() => undefined} />);
    expect(html).toContain('role="tablist" aria-label="Panels"');
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toContain('tabindex="0" title="The second"');
  });

  it('a press picks its tab, and the arrow keys move round the row', () => {
    const onPick = vi.fn();
    const tabs = (Tabs({ label: 'P', items, active: 'a', onPick }) as ReactElement<any>).props.children as ReactElement<any>[];
    tabs[2]!.props.onClick();
    tabs[0]!.props.onKeyDown({ key: 'ArrowLeft' });
    tabs[1]!.props.onKeyDown({ key: 'ArrowRight' });
    expect(onPick.mock.calls).toEqual([['c'], ['c'], ['c']]);
  });

  /** A row of three, driven the way a keyboard drives it: each key goes to the tab that holds focus, the row is drawn
   *  again after each pick, and focus moves only when the component moves it. */
  function keyboardRow() {
    let active = 'a';
    const buttons = [0, 1, 2].map((i) => ({ i, focus: vi.fn(() => { focused = i; }) }));
    let focused = 0;
    const row = { children: buttons };
    const draw = () => (Tabs({ label: 'P', items, active, onPick: (id) => { active = id; } }) as ReactElement<any>).props.children as ReactElement<any>[];
    const press = (key: string) => {
      const target = buttons[focused]!;
      draw()[focused]!.props.onKeyDown({ key, preventDefault: () => undefined, currentTarget: { parentElement: row, ...target } });
    };
    return { press, state: () => ({ active, focused }) };
  }

  it('ArrowRight twice from the first tab picks and focuses the third', () => {
    const row = keyboardRow();
    row.press('ArrowRight');
    row.press('ArrowRight');
    expect(row.state()).toEqual({ active: 'c', focused: 2 });
  });

  it('a vertical row is a column on the surface with its edge, says so, and moves with the up and down arrows', () => {
    const html = renderToStaticMarkup(<Tabs label="Strip" items={items} active="a" onPick={() => undefined} vertical />);
    expect(html).toContain('aria-orientation="vertical"');
    for (const s of ['flex-col', 'border-l border-line', 'bg-surface']) expect(html).toContain(s);
    expect(html).not.toContain('border-b border-line');
    const onPick = vi.fn();
    const tabs = (Tabs({ label: 'S', items, active: 'a', onPick, vertical: true }) as ReactElement<any>).props.children as ReactElement<any>[];
    tabs[0]!.props.onKeyDown({ key: 'ArrowDown' });
    tabs[0]!.props.onKeyDown({ key: 'ArrowUp' });
    tabs[0]!.props.onKeyDown({ key: 'ArrowRight' });
    expect(onPick.mock.calls).toEqual([['b'], ['c']]);
  });

  it('with an idPrefix each tab has an id and controls the one panel switched in place, whose ids the screen takes from the kit', () => {
    const html = renderToStaticMarkup(<Tabs label="P" items={items} active="b" onPick={() => undefined} idPrefix="studio" />);
    for (const id of ['a', 'b', 'c']) expect(html).toContain(`id="${tabId('studio', id)}"`);
    expect(html.match(new RegExp(`aria-controls="${tabPanelId('studio')}"`, 'g'))).toHaveLength(3);
    expect(tabId('studio', 'b')).not.toBe(tabPanelId('studio'));
    const bare = renderToStaticMarkup(<Tabs label="P" items={items} active="b" onPick={() => undefined} />);
    expect(bare).not.toContain('aria-controls');
    expect(bare).not.toContain(' id="');
  });

  it('End picks and focuses the last tab, Home the first', () => {
    const row = keyboardRow();
    row.press('End');
    expect(row.state()).toEqual({ active: 'c', focused: 2 });
    row.press('Home');
    expect(row.state()).toEqual({ active: 'a', focused: 0 });
  });
});

describe('the dot map', () => {
  const props = {
    label: 'Map', width: 100, height: 50, regions: [{ id: 'r', label: 'People', x: 10, y: 10 }],
    dots: [{ id: 'a', label: 'Sam', x: 10, y: 20, hue: 'accent' as const }, { id: 'b', label: 'Hades', x: 60, y: 20, hue: 'ok' as const }],
    links: [{ from: 'a', to: 'b', dashed: true }, { from: 'a', to: 'gone' }],
  };

  it('names the map, each patch and each dot; draws only links with both ends; hues are theme roles', () => {
    const html = renderToStaticMarkup(<DotMap {...props} lit={null} onPoint={() => undefined} onOpen={() => undefined} />);
    for (const s of ['aria-label="Map"', '>People<', 'aria-label="Sam"', 'aria-label="Hades"', 'fill-accent', 'fill-ok', 'stroke-dasharray="3 3"']) expect(html).toContain(s);
    expect(html.match(/<line/g)).toHaveLength(1);
  });

  it('pointing lights a dot, pressing or Enter opens it', () => {
    const onPoint = vi.fn();
    const onOpen = vi.fn();
    const svg = DotMap({ ...props, lit: 'a', onPoint, onOpen }) as ReactElement<any>;
    const sam = find(svg, 'circle')!;
    sam.props.onMouseEnter();
    sam.props.onMouseLeave();
    expect(onPoint.mock.calls).toEqual([['a'], [null]]);
    sam.props.onClick();
    sam.props.onKeyDown({ key: 'Enter' });
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(renderToStaticMarkup(svg)).toContain('stroke-accent');
  });
});

describe('the data table', () => {
  it('names its columns and each row by its first cell, under its caption', () => {
    const html = renderToStaticMarkup(<DataTable label='Steps' caption='Run 1' columns={['Step', 'Duration']} rows={[{ key: 'a', cells: ['daemon.start', '420 ms'] }]} />);
    for (const s of ['aria-label="Steps"', '>Run 1<', 'scope="col"', '>Duration<', 'scope="row"', '>daemon.start<', '>420 ms<']) expect(html).toContain(s);
  });
});
