// The gallery pages of the form controls Settings is built from (TextField, Select), placed in the Controls group.
import { useState } from 'react';
import { DataTable, DotMap, Select, TabBar, Tabs, TextField } from '../src/index.ts';
import { State, type Entry } from './registry.tsx';

function FieldDemo(props: Partial<Parameters<typeof TextField>[0]> & { start?: string }) {
  const [value, setValue] = useState(props.start ?? '');
  return <span className="w-96"><TextField label="Notes folder" {...props} value={value} onChange={setValue} /></span>;
}

const MONITORS = [{ id: 'primary', label: 'Main monitor' }, { id: 'left', label: 'Left monitor' }, { id: 'right', label: 'Right monitor' }] as const;
type MonitorId = (typeof MONITORS)[number]['id'];

function SelectDemo({ start, disabled, hideLabel }: { start: MonitorId | null; disabled?: boolean; hideLabel?: boolean }) {
  const [value, setValue] = useState<MonitorId | null>(start);
  return <Select label="Monitor" value={value} choices={MONITORS} onChange={setValue} disabled={disabled} hideLabel={hideLabel} hint={disabled ? 'Sample: turn on desktop mode first.' : undefined} />;
}

const TABS = [{ id: 'general', label: 'General', href: '#general' }, { id: 'streamer', label: 'Streamer', href: '#streamer' }, { id: 'desktop', label: 'Desktop', href: '#desktop' }];

function TabsDemo() {
  const [active, setActive] = useState('general');
  return <span className="w-full max-w-xl"><TabBar label="Sample sections" items={TABS} active={active} onPick={(id, e) => { e.preventDefault(); setActive(id); }} /></span>;
}

const PANELS = [{ id: 'movements', label: 'Movements' }, { id: 'model', label: 'Model' }, { id: 'voice', label: 'Voice', title: 'Sample: how it sounds' }] as const;
type PanelId = (typeof PANELS)[number]['id'];

function InPlaceTabsDemo({ fill, vertical }: { fill?: boolean; vertical?: boolean }) {
  const [active, setActive] = useState<PanelId>('movements');
  return <span className="w-full max-w-xl"><Tabs label="Sample panels" items={PANELS} active={active} onPick={setActive} fill={fill} vertical={vertical} /></span>;
}

const CLIS = [{ id: 'brain', label: 'Brain' }] as const;
const HELPERS = [{ id: 'chat', label: 'Chat' }, { id: 'data', label: 'Data Scientist' }] as const;
type CliId = (typeof CLIS)[number]['id'] | (typeof HELPERS)[number]['id'];

function GroupedTabsDemo({ start }: { start: boolean }) {
  const [active, setActive] = useState<CliId>('brain');
  const [open, setOpen] = useState(start);
  return <span className="w-full max-w-xl"><Tabs<CliId> label="Sample CLIs" items={CLIS} active={active} onPick={setActive} more={{ label: 'Helpers', items: HELPERS, open, onToggle: setOpen }} /></span>;
}

/** The tab bar sits in the Layout group, after the page header. */
export const TAB_ENTRIES: Entry[] = [
  {
    id: 'tab-bar', group: 'Layout', title: 'Tab bar', kit: ['TabBar'],
    render: () => (
      <>
        <State name="three sections, the first in use"><TabsDemo /></State>
        <State name="two sections (a profile that hides one)"><span className="w-full max-w-xl"><TabBar label="Sample" items={[TABS[0]!, TABS[2]!]} active="desktop" /></span></State>
      </>
    ),
  },
  {
    id: 'tabs', group: 'Layout', title: 'Tabs', kit: ['Tabs'],
    render: () => (
      <>
        <State name="three panels, the first selected"><InPlaceTabsDemo /></State>
        <State name="filling the width"><InPlaceTabsDemo fill /></State>
        <State name="standing in a column (a strip beside a full preview)"><InPlaceTabsDemo vertical /></State>
        <State name="a folded group at the end (the Brain first, its Helpers behind one button)"><GroupedTabsDemo start={false} /></State>
        <State name="the group open"><GroupedTabsDemo start /></State>
      </>
    ),
  },
];

const STEPS = [
  { key: 'a', cells: ['daemon.start', '12:00:00.000', '12:00:00.420', '420 ms', '—'] },
  { key: 'b', cells: ['companion.model', '12:00:00.420', '12:00:01.650', '1.2 s', 'warm, 3.1 MB'] },
];

/** The data table sits in the Status group, after the fact list. */
export const TABLE_ENTRIES: Entry[] = [
  {
    id: 'data-table', group: 'Status', title: 'Data table', kit: ['DataTable'],
    render: () => (
      <>
        <State name="a run's steps, with its caption"><span className="w-full max-w-3xl"><DataTable label="Sample steps" caption="Sample run · 12:00" columns={['Step', 'Start', 'End', 'Duration', 'Transfer']} rows={STEPS} /></span></State>
        <State name="narrow (scrolls inside itself)"><span className="w-64"><DataTable label="Sample steps" columns={['Step', 'Start', 'End', 'Duration', 'Transfer']} rows={STEPS} /></span></State>
      </>
    ),
  },
];

const REGIONS = [{ id: 'p', label: 'People', x: 80, y: 24 }, { id: 'g', label: 'Games', x: 240, y: 24 }];
const DOTS = [
  { id: 'a', label: 'Sample friend', x: 70, y: 70, hue: 'accent' as const },
  { id: 'b', label: 'Sample viewer', x: 100, y: 95, hue: 'accent' as const },
  { id: 'c', label: 'Sample game', x: 240, y: 80, hue: 'accent-2' as const },
];
const LINKS = [{ from: 'a', to: 'c' }, { from: 'b', to: 'c', dashed: true }];

/** The map with its pointer live, so the gallery shows a lit dot. */
function LiveMap() {
  const [lit, setLit] = useState<string | null>('c');
  return <DotMap label="Sample map" width={320} height={130} regions={REGIONS} dots={DOTS} links={LINKS} lit={lit} onPoint={setLit} onOpen={() => undefined} />;
}

/** The dot map sits in the Memory group, after the text link. */
export const MAP_ENTRIES: Entry[] = [
  {
    id: 'dot-map', group: 'Memory', title: 'Dot map', kit: ['DotMap'],
    render: () => (
      <>
        <State name="a dot pointed at (lit, with its lines)"><span className="w-full max-w-md"><LiveMap /></span></State>
        <State name="nothing pointed at"><span className="w-full max-w-md"><DotMap label="Sample map" width={320} height={130} regions={REGIONS} dots={DOTS} links={LINKS} lit={null} onPoint={() => undefined} onOpen={() => undefined} /></span></State>
      </>
    ),
  },
];

export const FORM_ENTRIES: Entry[] = [
  {
    id: 'text-field', group: 'Controls', title: 'Text field', kit: ['TextField'],
    render: () => (
      <>
        <State name="empty, with a hint"><FieldDemo placeholder="Documents › Nakama" hint="Sample: where your companion keeps its notes." mono /></State>
        <State name="filled"><FieldDemo start="Nakama folder › notes" mono /></State>
        <State name="refused (an error replaces the hint)"><FieldDemo start="notes" mono error="Sample: that folder is not on this computer." /></State>
        <State name="a number, label hidden"><FieldDemo label="Longest message" hideLabel type="number" start="300" min={1} max={2000} /></State>
        <State name="a time"><FieldDemo label="Quiet hours start" type="time" start="22:00" /></State>
        <State name="disabled"><FieldDemo start="Nakama folder" disabled mono /></State>
        <State name="a page of text (multiline)"><FieldDemo label="Sample note" multiline start={'# Sample\nA page the companion keeps.'} /></State>
      </>
    ),
  },
  {
    id: 'select', group: 'Controls', title: 'Select', kit: ['Select'],
    render: () => (
      <>
        <State name="a choice made"><SelectDemo start="primary" /></State>
        <State name="not known yet (nothing picked)"><SelectDemo start={null} /></State>
        <State name="label hidden (a table cell)"><SelectDemo start="left" hideLabel /></State>
        <State name="disabled, with why"><SelectDemo start="primary" disabled /></State>
      </>
    ),
  },
];
