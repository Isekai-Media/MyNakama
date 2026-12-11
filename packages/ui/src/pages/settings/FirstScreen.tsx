import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DangerZone, RowGroup } from '@nakama/kit';
import { useSettings } from '../../store/settings.ts';
import { DEFAULT_COMPANION_PREFS, type CompanionPreferencesPatch } from '../../lib/companionPrefs.ts';
import { ResetRow } from './rows/ResetRow.tsx';
import { CostLine } from './CostLine.tsx';
import { NameRow } from './rows/NameRow.tsx';
import { GENERAL_TOPICS } from './topics.ts';
import { TopicList, toggled } from './TopicList.tsx';

/** The address's topic (`/settings?topic=<id>`, where every old More address lands), when it names one. */
function wantedTopic(params: URLSearchParams): string | null {
  const id = params.get('topic');
  return id && GENERAL_TOPICS.some((t) => t.id === id) ? id : null;
}

/**
 * General: the name at the top (Stream mode lives in the Streamer tab), then the main topics, each opening in place
 * (no "more" link, no list page), then today's cost and the danger zone. The desktop-only settings live in the Desktop
 * tab, the streamer ones in the Streamer tab.
 */
export function FirstScreen() {
  const snapshot = useSettings((s) => s.snapshot);
  const save = useSettings((s) => s.save);
  const error = useSettings((s) => s.error);
  const [params] = useSearchParams();
  const wanted = wantedTopic(params);
  const [open, setOpen] = useState<readonly string[]>(() => (wanted ? [wanted] : []));
  // An old address followed while General is already showing opens its topic too.
  useEffect(() => { if (wanted) setOpen((o) => toggled(o, wanted, true)); }, [wanted]);
  if (!snapshot) return <p role="status" className="text-caption text-ink-muted">{error ?? 'Loading settings…'}</p>;
  const prefs = snapshot.settings.companion ?? DEFAULT_COMPANION_PREFS;
  const saveCompanion = (patch: CompanionPreferencesPatch) => void save({ companion: patch });
  return (
    <div className="flex flex-col gap-gutter min-w-0">
      <RowGroup title="You">
        <NameRow />
      </RowGroup>
      <TopicList topics={GENERAL_TOPICS} open={open} onToggle={(id, next) => setOpen((o) => toggled(o, id, next))} />
      <CostLine />
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
      <DangerZone>
        <ResetRow prefs={prefs} save={saveCompanion} />
      </DangerZone>
    </div>
  );
}
