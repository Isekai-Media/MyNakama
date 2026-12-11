import type { ReactNode } from 'react';
import { glanceView } from '../../adapters/streamer.ts';
import type { DaemonState } from '../../store/connection.ts';
import { HISTORY_LIMIT, type GlanceData } from './glanceData.ts';
import { GlanceFacts, GlanceGroup, GlanceNote } from './glanceParts.tsx';

/** The groups across the full-width row: one column on a phone, up to three side by side (literal: Tailwind scans it). */
const TILE_GRID = 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-5 min-w-0';
const when = (ts: number) => new Date(ts).toLocaleString();

/**
 * The last read as facts (`adapters/streamer.ts` `glanceView`); every fact is unknown while the daemon is away. `ai`:
 * the AI group (its own live reads, `panels/AiPanel.tsx`), placed right after Daemon.
 */
export function GlanceTiles({ data, daemon, ai }: { data: GlanceData; daemon: DaemonState; ai?: ReactNode }) {
  const v = glanceView(data, daemon, HISTORY_LIMIT, when);
  return <div className={TILE_GRID}>
    <GlanceGroup title="Platforms">
      {v.warning && <p role="status" className="type-warning">{v.warning}</p>}
      <GlanceFacts items={v.platforms} />
    </GlanceGroup>
    <GlanceGroup title="Chat lines"><GlanceFacts items={v.chatLines} /><GlanceNote>{v.chatNote}</GlanceNote></GlanceGroup>
    <GlanceGroup title="Daemon"><GlanceFacts items={v.daemon} /></GlanceGroup>
    {ai}
    <GlanceGroup title="OBS sources">
      {v.obsNote && <p className="type-body">{v.obsNote}</p>}
      {v.obsSources.length > 0 && <GlanceFacts items={v.obsSources} />}
    </GlanceGroup>
    <GlanceGroup title="Companion build"><GlanceFacts items={v.build} /></GlanceGroup>
  </div>;
}
