// The gallery pages of the folding layout (test round 2026-11-23): cards in columns that close up when one folds, the
// side panel that folds to the edge, and the save-location chip.
import { useState } from 'react';
import { Card, CardColumns, EmptyState, EventRow, LocationChip, SidePanel, StatusPill, type ColumnCount } from '../src/index.ts';
import { EVENTS } from './sample.ts';
import { State, type Entry } from './registry.tsx';

function ColumnsDemo({ columns }: { columns: ColumnCount }) {
  return (
    <span className="w-full">
      <CardColumns columns={columns}>
        <Card icon="chat" title="Chat" subtitle="Fold me: Stream events moves up." collapsed={<StatusPill tone="ok" label="Live" />}>
          <p className="text-body text-ink">A tall card.</p>
          <p className="text-body text-ink-muted">Line two.</p>
          <p className="text-body text-ink-muted">Line three.</p>
          <p className="text-body text-ink-muted">Line four.</p>
        </Card>
        <Card icon="mic" title="AI" subtitle="The second column keeps its place.">
          <p className="text-body text-ink">A shorter card.</p>
        </Card>
        <Card icon="star" title="Stream events" subtitle="Under Chat when there are two columns.">
          {EVENTS.slice(0, 2).map((e) => <EventRow key={e.id} {...e} />)}
        </Card>
      </CardColumns>
    </span>
  );
}

function PanelDemo({ start }: { start: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <span className="flex w-full max-w-2xl h-56 border border-line rounded-card overflow-hidden">
      <span className="flex-1 min-w-0 p-4 text-body text-ink-muted bg-canvas">The working area takes the room the panel gives back.</span>
      <SidePanel title="Lifecycle log" aside="3 events" open={open} onToggle={setOpen}>
        <span className="p-4 text-caption text-ink-muted">spawn requested · spawn started · first output</span>
      </SidePanel>
    </span>
  );
}

/** Placed in the Layout group, after the card shell. */
export const FOLD_ENTRIES: Entry[] = [
  {
    id: 'card-columns', group: 'Layout', title: 'Card columns', kit: ['CardColumns'],
    render: () => (
      <>
        <State name="two columns, an odd count: the last card spans the full row under them"><ColumnsDemo columns={2} /></State>
        <State name="three columns"><ColumnsDemo columns={3} /></State>
        <State name="one column (a phone)"><span className="w-96"><ColumnsDemo columns={1} /></span></State>
      </>
    ),
  },
  {
    id: 'side-panel', group: 'Layout', title: 'Side panel', kit: ['SidePanel'],
    render: () => (
      <>
        <State name="open"><PanelDemo start /></State>
        <State name="folded to the edge"><PanelDemo start={false} /></State>
      </>
    ),
  },
];

/** Placed in the Status group, after the status pill. */
export const CHIP_ENTRIES: Entry[] = [
  {
    id: 'location-chip', group: 'Status', title: 'Location chip', kit: ['LocationChip'],
    render: () => (
      <>
        <State name="the default place"><LocationChip label="Saved in" place="Documents › Nakama" tag="Default" tone="ok" title="Sample: 512 KB · 1,204 rows" /></State>
        <State name="a chosen folder, opening it on a press"><LocationChip label="Saved in" place="D: › Stream › Nakama notes" tag="Your folder" tone="ok" onOpen={() => undefined} /></State>
        <State name="not saving"><LocationChip label="Saved in" place="Documents › Nakama" tag="Default" tone="warning" /></State>
        <State name="not known yet"><LocationChip label="Saved in" place="…" tone="loading" /></State>
        <State name="beside a card, for scale"><span className="w-96"><Card icon="layers" title="Notes" collapsible={false}><EmptyState title="Nothing yet" /></Card></span></State>
      </>
    ),
  },
];
