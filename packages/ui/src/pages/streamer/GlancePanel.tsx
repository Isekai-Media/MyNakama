import { useEffect, useState } from 'react';
import { Btn, Icon, StatusPill } from '@nakama/kit';
import { glanceSummary } from '../../adapters/streamer.ts';
import { useConnection } from '../../store/connection.ts';
import { GlanceTiles } from './GlanceTiles.tsx';
import { AiPanel } from './panels/AiPanel.tsx';
import { GLANCE_CONTROLS } from './glanceControls.ts';
import { readGlance, type GlanceData } from './glanceData.ts';

/** The glance's one read: when the block mounts and on each refresh, never on a timer. */
function useGlance() {
  const [data, setData] = useState<GlanceData>({});
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(true);
  const [lastReadAt, setLastReadAt] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setData({});
    void readGlance(controller.signal).then(next => {
      if (!controller.signal.aborted) { setData(next); setLastReadAt(Date.now()); setBusy(false); }
    });
    return () => controller.abort();
  }, [revision]);
  return { data, busy, lastReadAt, refresh: () => setRevision(n => n + 1) };
}

/** The closed card's one line: what matters as a few pills (the daemon, each platform, OBS, the chat lines held).
 *  It is mounted only while the card is closed, and reads once then. */
export function GlanceSummary() {
  const daemon = useConnection(s => s.daemon);
  const { data, busy } = useGlance();
  if (busy && daemon === 'connected') return <StatusPill tone="loading" label="Reading…" />;
  return <span role="status" aria-label="At a glance, in short" className="flex flex-wrap gap-1.5">
    {glanceSummary(data, daemon).map(({ id, tone, label }) => <StatusPill key={id} tone={tone} label={label} />)}
  </span>;
}

export function GlancePanel() {
  const daemon = useConnection(s => s.daemon);
  const { data, busy, lastReadAt, refresh } = useGlance();
  return <div className="flex flex-col gap-3 min-w-0">
    <div className="flex items-center justify-between gap-3">
      <p className="type-hint">
        {lastReadAt !== null && <>Last read <time dateTime={new Date(lastReadAt).toISOString()}>{new Date(lastReadAt).toLocaleString()}</time>. </>}
        Read when opened or refreshed.
      </p>
      <Btn loading={busy} icon={<Icon name="refresh" />} onClick={refresh}>{busy ? 'Reading…' : 'Refresh'}</Btn>
    </div>
    <GlanceTiles data={data} daemon={daemon} ai={<AiPanel />} />
    {GLANCE_CONTROLS.map(({ id, Component }) => <Component key={id} />)}
  </div>;
}
