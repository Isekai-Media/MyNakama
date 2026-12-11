import { useCallback, useEffect, useRef, useState } from 'react';
import { LocationChip, Segmented, Toggle } from '@nakama/kit';
import { saveLocation } from '../../adapters/memoryTimeline.ts';
import { revealKnowledge } from '../../api/knowledge.ts';
import { displayPlace } from '../../lib/displayPath.ts';
import { getRecordSince, getRecordStatus, type RecordLine, type RecordStatus } from '../../api/record.ts';
import { usePageVisible } from '../../hooks/usePageVisible.ts';
import { AppPage } from '../../shell/AppPage.tsx';
import { useStreamerFacts } from '../../shell/useStreamerFacts.ts';
import { NotebookPanel } from '../notebook/NotebookPanel.tsx';
import { MEMORY_SECTION_LABEL } from './label.ts';
import { NOTEBOOK_LABEL, SECOND_BRAIN_LABEL } from './secondBrainLabels.ts';
import { NotesTab } from './NotesTab.tsx';
import { FRESH_MAX, READ_FAILED, headerText } from './memoryView.ts';
import { pollWhileVisible } from './poll.ts';
import { StreamsTab } from './StreamsTab.tsx';
import { useNakamaFolder } from './usePathBases.ts';
import { ViewersTab } from './ViewersTab.tsx';

// Sessions: the id stays `streams` (rule 4), the word a person reads is Sessions.
export const TABS = [
  { id: 'streams', label: 'Sessions' },
  { id: 'viewers', label: 'Viewers' },
  // The Second brain tab (2026-11-28): what the companion has learned; the notebook keeps its name.
  { id: 'notes', label: SECOND_BRAIN_LABEL },
  { id: 'notebook', label: NOTEBOOK_LABEL },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** The tabs a person sees: Viewers only once streamer is set up (read the way the nav reads it,
 *  `useStreamerFacts`). A desktop user has no viewers to list. */
export const memoryTabs = (streamerSetUp: boolean): ReadonlyArray<(typeof TABS)[number]> =>
  TABS.filter((t) => t.id !== 'viewers' || streamerSetUp);

const SHOW_HIDDEN = 'Show the words of hidden lines';
const OPEN_FOLDER_HINT = 'Press to open the folder.';
const SUBTITLE = 'Who said what and what happened, saved on this computer, as one timeline per session or viewer.';

/**
 * The Memory section (concept 04, the memory journal): the memory file, read only. Sessions and viewers as a library
 * beside a reading pane, the chosen one as a timeline of who said what and what happened; the companion's notes and
 * notebook as the other two views. While the page is visible it reads the rows saved since the newest one it holds,
 * from the file, never from the live socket. Where it is all saved is the header's chip, left of the bell, because
 * it is important to see; a press opens the folder.
 */
export function MemoryPage() {
  const visible = usePageVisible();
  const { setUp } = useStreamerFacts();
  const tabs = memoryTabs(setUp);
  const [picked, setTab] = useState<TabId>('streams');
  // A tab that is not shown (Viewers, once streamer is turned off) falls back to Sessions.
  const tab: TabId = tabs.some((t) => t.id === picked) ? picked : 'streams';
  const [status, setStatus] = useState<RecordStatus | null>(null);
  const [fresh, setFresh] = useState<RecordLine[]>([]);
  const [detail, setDetail] = useState(false);
  const [failed, setFailed] = useState(false);
  const newest = useRef<number | null>(null);
  const detailRef = useRef(detail);
  detailRef.current = detail;

  const tick = useCallback(async (signal?: AbortSignal) => {
    try {
      const s = await getRecordStatus(signal);
      if (signal?.aborted) return;
      setStatus(s); setFailed(false);
      if (!s.on) return;
      if (newest.current === null) { newest.current = s.rows; return; } // the first read marks where "since" starts
      const page = await getRecordSince(newest.current, detailRef.current, signal);
      if (signal?.aborted || page.rows.length === 0) return;
      newest.current = page.rows.at(-1)!.id;
      setFresh((held) => [...held, ...page.rows].slice(-FRESH_MAX));
    } catch (err) {
      if (!signal?.aborted) setFailed(true);
      throw err;
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    void tick(controller.signal).catch(() => undefined);
    const stop = pollWhileVisible(document, () => tick(controller.signal));
    return () => { stop(); controller.abort(); };
  }, [visible, tick]);

  const lines = tab === 'streams' || tab === 'viewers';
  const { bases, knowledge } = useNakamaFolder(status?.on ? status.path : null);
  const chip = (
    <LocationChip
      {...saveLocation(knowledge, status, failed, displayPlace)}
      title={[status ? headerText(status, bases) : null, knowledge ? OPEN_FOLDER_HINT : null].filter(Boolean).join(' ') || undefined}
      onOpen={knowledge ? () => void revealKnowledge().catch(() => undefined) : undefined}
    />
  );
  return (
    <AppPage title={MEMORY_SECTION_LABEL} subtitle={SUBTITLE} status={chip}>
      <div className="flex flex-wrap items-center gap-4">
        <Segmented label="View" choices={tabs} value={tab} isDefault={tab === 'streams'} onPick={setTab} />
        {lines && <Toggle label={SHOW_HIDDEN} checked={detail} onChange={(on) => { setFresh([]); setDetail(on); }} />}
        {lines && <span className="type-hint">{SHOW_HIDDEN}</span>}
      </div>
      {failed && <p role="alert" className="text-caption text-action">{READ_FAILED}</p>}
      {status?.on && status.notice && <p role="status" className="type-warning">{status.notice}</p>}
      {tab === 'streams' && <StreamsTab fresh={fresh} detail={detail} />}
      {tab === 'viewers' && <ViewersTab fresh={fresh} detail={detail} />}
      {tab === 'notes' && <NotesTab />}
      {tab === 'notebook' && <NotebookPanel />}
    </AppPage>
  );
}
