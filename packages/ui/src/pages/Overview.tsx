import { CardColumns, ConnectionTile } from '@nakama/kit';
import { connectionTiles } from '../adapters/links.ts';
import { useCardColumns } from '../hooks/useCardColumns.ts';
import { AppPage } from '../shell/AppPage.tsx';
import { useStreamerFacts } from '../shell/useStreamerFacts.ts';
import { useConnection } from '../store/connection.ts';
import { useObsScene } from '../store/obsScene.ts';
import { CompanionCard } from './overview/CompanionCard.tsx';
import { ConnectAgentCard } from './overview/ConnectAgentCard.tsx';
import { HelpersCard } from './overview/HelpersCard.tsx';
import { QuickSettingsCard } from './overview/QuickSettingsCard.tsx';
import { MemoryCard } from './overview/StreamCards.tsx';
import { streamTiles } from './overview/streamTiles.ts';

/**
 * Overview, the home screen (concept 01, the kit's Overview mock): the app's links, the companion and its power, the
 * helpers behind it, and the stream, memory and settings at a glance. Composition only: each block is a kit
 * component fed by an adapter (docs/ui/ARCHITECTURE.md), and the banner and the bell are AppPage's.
 * Streamer parts only for a streamer: the app's health shows for everyone; the Streamer.bot and
 * OBS tiles show only once streamer is set up (the one reading, `useStreamerFacts`), and read Off while Stream mode is
 * off; there is no Streamer card: the live desk is the Streamer section. The stream's
 * chat window opens from the Streamer section's header only; the companion's own "Open chat" is in its card.
 * "Connect an agent" is always here, last: the agents paired through the plugin door and the place to pair one.
 */
export function Overview() {
  const daemon = useConnection((s) => s.daemon);
  const health = useConnection((s) => s.health);
  const obs = useObsScene((s) => s.snapshot);
  const { setUp, streamingNow } = useStreamerFacts();
  const connected = daemon === 'connected';
  const tiles = streamTiles(connectionTiles({ daemon, health, obs, streamer: setUp }), streamingNow);
  const columns = useCardColumns('paired');

  return (
    <AppPage
      title="Overview"
      subtitle={setUp ? 'Live state of your daemon, Streamer.bot link, and personas.' : 'Live state of your daemon and personas.'}
      lead={(
        <div className={`grid grid-cols-1 gap-4 ${setUp ? 'md:grid-cols-3' : ''}`}>
          {tiles.map((tile) => <ConnectionTile key={tile.name} {...tile} />)}
        </div>
      )}
    >
      {/* The system cards above stay as they are; these go two per row from lg, the last spanning the row when the
          count is odd (the kit's CardColumns, 2026-11-24). */}
      <CardColumns columns={columns}>
        <CompanionCard connected={connected} className="" />
        <HelpersCard connected={connected} className="" />
        <MemoryCard connected={connected} className="" />
        <QuickSettingsCard connected={connected} className="" />
        <ConnectAgentCard connected={connected} className="" />
      </CardColumns>
    </AppPage>
  );
}
