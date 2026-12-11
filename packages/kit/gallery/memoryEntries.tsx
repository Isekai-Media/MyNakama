// memory-slice: the gallery pages of the Memory screen's kit components (Timeline, SearchField, TextLink).
import { useState } from 'react';
import { SearchField, TextLink, Timeline, TimelineDay, TimelineEntry } from '../src/index.ts';
import { State, type Entry } from './registry.tsx';
import { T0 } from './sample.ts';

const MIN = 60_000;
const at = (ms: number) => ({ time: new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), dateTime: new Date(ms).toISOString() });

function SearchDemo() {
  const [value, setValue] = useState('');
  return <span className="w-80"><SearchField label="Find a viewer by name" value={value} onChange={setValue} /></span>;
}

export const MEMORY_ENTRIES: Entry[] = [
  {
    id: 'timeline', group: 'Memory', title: 'Timeline', kit: ['Timeline', 'TimelineDay', 'TimelineEntry'],
    render: () => (
      <>
        <State name="a stream: who said what, and what happened">
          <span className="w-full max-w-2xl">
            <Timeline label="Sample stream">
              <TimelineDay label="Tue 18 Nov 2026" />
              <TimelineEntry {...at(T0)} who="Streamer" kind={{ label: 'mic', icon: 'mic', tone: 'idle' }} text="Sample: we are live, say hi to the dragon." />
              <TimelineEntry {...at(T0 + MIN)} who="MoonlitFen" kind={{ label: 'mention', icon: 'bell', tone: 'active' }} text="Sample: @nakama did you see that barrel roll?" />
              <TimelineEntry {...at(T0 + 2 * MIN)} who="tovar" kind={{ label: 'companion reply', icon: 'sparkle', tone: 'idle' }} text="Sample: I did. I may have practised it." />
              <TimelineEntry {...at(T0 + 3 * MIN)} who="kettle_corn" kind={{ label: 'event', icon: 'star', tone: 'idle' }} text="follow" />
            </Timeline>
          </span>
        </State>
        <State name="marks: a test line, a hidden line (no words, no name)">
          <span className="w-full max-w-2xl">
            <Timeline label="Marks">
              <TimelineEntry {...at(T0)} who="Aster" kind={{ label: 'chat', icon: 'chat', tone: 'idle' }} marks={['test']} text="Sample: a test line." />
              <TimelineEntry {...at(T0 + MIN)} who="" kind={{ label: 'chat', icon: 'chat', tone: 'idle' }} marks={['hidden']} text="" />
            </Timeline>
          </span>
        </State>
        <State name="across streams (a viewer's lines, each with its stream)">
          <span className="w-full max-w-2xl">
            <Timeline label="One viewer">
              <TimelineDay label="Tue 18 Nov 2026" />
              <TimelineEntry {...at(T0)} who="Aster" kind={{ label: 'chat', icon: 'chat', tone: 'idle' }} stream="stream of 18/11/2026" text="Sample: first time here." />
              <TimelineDay label="Wed 12 Nov 2026" />
              <TimelineEntry {...at(T0 - 6 * 24 * 60 * MIN)} who="Aster" kind={{ label: 'chat', icon: 'chat', tone: 'idle' }} stream="no stream" text="Sample: said outside a stream." />
            </Timeline>
          </span>
        </State>
      </>
    ),
  },
  {
    id: 'search-field', group: 'Memory', title: 'Search field', kit: ['SearchField'],
    render: () => <State name="empty, then typed into"><SearchDemo /></State>,
  },
  {
    id: 'text-link', group: 'Memory', title: 'Text link', kit: ['TextLink'],
    render: () => (
      <>
        <State name="idle"><TextLink href="#memory">Open Memory: everything said, saved</TextLink></State>
        <State name="external"><TextLink href="https://streamer.bot" external>Get Streamer.bot</TextLink></State>
      </>
    ),
  },
];
