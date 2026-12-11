import { useState } from 'react';
import { Card, CardColumns, StatusPill, loadSectionOpen } from '@nakama/kit';
import { loadPill } from '../../adapters/streamer.ts';
import { BrainCliButton } from './BrainCliButton.tsx';
import { useCardColumns } from '../../hooks/useCardColumns.ts';
import { AppPage } from '../../shell/AppPage.tsx';
import { usePersonas } from '../../store/personas.ts';
import { useBrainLoad } from '../brainLoad/useBrainLoad.ts';
import { STREAMER_PANELS, type StreamerPanel } from './panels.ts';

/** One registry entry as the kit's Card, which folds from its header and remembers its state per viewer under the
 *  entry's id. The screen holds the state too, so a closed card unmounts its body (its reads and sockets stop) and
 *  shows its `Summary`, when it has one, in the header instead. */
function Panel({ panel: { id, title, subtitle, icon, Component, Summary, Aside } }: { panel: StreamerPanel }) {
  const [open, setOpen] = useState(() => loadSectionOpen(id));
  return (
    <Card id={id} icon={icon} title={title} subtitle={subtitle} aside={open && Aside ? <Aside /> : undefined} open={open} onToggle={setOpen} collapsed={!open && Summary ? <Summary /> : undefined}>
      {open && <Component />}
    </Card>
  );
}

/**
 * Streamer (concept 03, the Broadcast Desk): At a glance as one full-width row on top (the read-only facts and the
 * voice's Listen row), then the detail cards (the live chat with each line's route, the AI, stream events) in the
 * kit's card columns: three columns down to one with no sideways scroll, each column its own stack, so folding a card
 * lets the cards under it move up (2026-11-23). The registry owns names, order and which card is the top row;
 * each panel owns its reads and its module gates. The load line is the header's status and the lead; "Open stream chat" lives in the Chat card.
 */
export function Streamer({ panels = STREAMER_PANELS }: { panels?: readonly StreamerPanel[] }) {
  // A persona turned On or Off restarts the load line's reads.
  const onKey = usePersonas((s) => s.order.filter((id) => s.byId[id]?.enabled).join(','));
  const load = useBrainLoad(onKey);
  const columns = useCardColumns('paired');
  return (
    <AppPage
      title="Streamer"
      subtitle="Live chat, companion voice, stream events and connections."
      status={<><BrainCliButton /><StatusPill {...loadPill(load)} /></>}
      lead={<p role="status" className="text-body text-ink-muted">{load.line}</p>}
    >
      {panels.filter((p) => p.top).map((panel) => <Panel key={panel.id} panel={panel} />)}
      <CardColumns columns={columns}>
        {panels.filter((p) => !p.top).map((panel) => <Panel key={panel.id} panel={panel} />)}
      </CardColumns>
    </AppPage>
  );
}
