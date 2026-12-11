// The Settings page of the gallery: the screen's frame (the tab bar, a group of rows, one row per control kind, a
// locked row, the danger zone) composed the way Nakama's Settings composes it. Placed in the Layout group, after Tabs.
import { useState } from 'react';
import { Btn, DangerAction, DangerZone, RowGroup, Segmented, Select, SettingRow, SettingsGrid, Slider, TabBar, TextField, Toggle } from '../src/index.ts';
import { State, type Entry } from './registry.tsx';

const TABS = [{ id: 'general', label: 'General', href: '#general' }, { id: 'streamer', label: 'Streamer', href: '#streamer' }, { id: 'desktop', label: 'Desktop', href: '#desktop' }];
const MONITORS = [{ id: 'primary', label: 'Main monitor' }, { id: 'left', label: 'Left monitor' }] as const;
const THEMES = [{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }, { id: 'purple', label: 'Purple' }] as const;

/** One whole Settings screen of sample rows, with its state live so every control can be tried. */
function SampleSettings() {
  const [tab, setTab] = useState('general');
  const [quiet, setQuiet] = useState(true);
  const [size, setSize] = useState(100);
  const [monitor, setMonitor] = useState<'primary' | 'left' | null>('primary');
  const [folder, setFolder] = useState('Nakama folder › notes');
  const [theme, setTheme] = useState<'dark' | 'light' | 'purple'>('dark');
  const [reset, setReset] = useState(false);
  return (
    <div className="flex flex-col gap-4 w-full min-w-0">
      <TabBar label="Sample settings sections" items={TABS} active={tab} onPick={(id, e) => { e.preventDefault(); setTab(id); }} />
      <SettingsGrid>
        <RowGroup title="Companion" description="Sample: how it looks and when it rests.">
          <SettingRow
            label="Size"
            help="Sample: smaller or larger on screen."
            below={<Slider label="Companion size" value={size} min={50} max={200} step={5} onChange={setSize} format={(v) => `${v}%`} />}
          />
          <SettingRow label="Quiet hours" help="Sample: no idle thoughts at night." control={<Toggle checked={quiet} label="Quiet hours" onChange={setQuiet} />} />
          <SettingRow label="Theme" help="Sample: kept on this computer." control={<Segmented label="Theme" hideLabel choices={THEMES} value={theme} isDefault={theme === 'dark'} onPick={setTheme} />} />
        </RowGroup>
        <RowGroup title="Where things go">
          <SettingRow label="Monitor" help="Sample: the display it shows on." control={<Select label="Monitor" hideLabel value={monitor} choices={MONITORS} onChange={setMonitor} />} />
          <SettingRow label="Notes folder" help="Sample: where it writes its notes." below={<TextField label="Notes folder" hideLabel value={folder} onChange={setFolder} mono />} />
          <SettingRow
            label="Sleep when fullscreen"
            help="Sample: pause while a game fills the screen."
            control={<Toggle checked={false} label="Sleep when fullscreen" disabled />}
            note="Sample: this waits for desktop mode."
          />
        </RowGroup>
      </SettingsGrid>
      <DangerZone>
        <DangerAction
          label="Reset preferences"
          help="Sample: size, monitor and quiet hours back to their defaults; memories are kept."
          action={<Btn variant="danger" onClick={() => setReset(true)}>Reset preferences</Btn>}
          status={reset ? <p role="status" className="text-caption text-ok">Sample: back to the defaults.</p> : undefined}
        />
      </DangerZone>
    </div>
  );
}

export const SETTINGS_ENTRIES: Entry[] = [
  {
    id: 'settings', group: 'Layout', title: 'Settings', kit: ['RowGroup', 'SettingsGrid', 'SettingRow', 'DangerZone', 'DangerAction'],
    render: () => (
      <>
        <State name="the whole screen (two groups side by side on a wide window)"><SampleSettings /></State>
        <State name="a phone (the groups stack, each control drops under its words)"><span className="w-96 max-w-full"><SampleSettings /></span></State>
        <State name="one row of each kind">
          <span className="w-full max-w-xl flex flex-col gap-3">
            <SettingRow label="A toggle" help="Sample: on or off at once." control={<Toggle checked label="A toggle" />} />
            <SettingRow label="A select" help="Sample: one out of a list." control={<Select label="A select" hideLabel value="primary" choices={MONITORS} onChange={() => undefined} />} />
            <SettingRow label="A text field" help="Sample: a typed value." below={<TextField label="A text field" hideLabel value="300" type="number" onChange={() => undefined} />} />
            <SettingRow label="A slider" help="Sample: a feel more than a number." below={<Slider label="A slider" value={70} onChange={() => undefined} />} />
          </span>
        </State>
      </>
    ),
  },
];
