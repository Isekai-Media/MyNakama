import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Btn, Card } from '@nakama/kit';
import { useModule } from '../../shell/useModule.ts';
import { STREAMER_HUB } from '../../lib/profile.ts';
import { useStreamerSetup } from '../../store/streamerSetup.ts';
import { STREAMER_TOPICS } from './streamerTopics.ts';
import { TopicList, toggled } from './TopicList.tsx';
import { StreamModeSwitch } from '../overview/StreamModeSwitch.tsx';

/** The address's topic (`/settings/streamer?topic=<id>`, the Overlays area's "Its look is in Settings"), when it
 *  names one of the tab's topics; a missing or unknown one opens nothing. */
export function wantedStreamerTopic(params: URLSearchParams): string | null {
  const id = params.get('topic');
  return id && STREAMER_TOPICS.some((t) => t.id === id) ? id : null;
}

const STREAMER_ONLY = 'Available in the streamer profile.';

/** Settings → Streamer for a set-up streamer: Stream mode at the top, "Finish setting up" while a step is left, then the
 *  main topics, Overlay, OBS and Chat, each opening in place; `?topic=<id>` opens that one. A user not set up never
 *  reaches here (SettingsLayout shows "Set up streamer mode" in its place). */
export function StreamerTab() {
  const [params] = useSearchParams();
  const wanted = wantedStreamerTopic(params);
  const [open, setOpen] = useState<readonly string[]>(wanted ? [wanted] : []);
  const setup = useStreamerSetup((s) => s.view);
  const openSetup = useStreamerSetup((s) => s.open);
  const streamer = useModule(STREAMER_HUB);
  if (!streamer) return <p className="text-body text-ink-muted text-center py-10">{STREAMER_ONLY}</p>;
  return (
    <div className="flex flex-col gap-gutter min-w-0">
      {/* The very top: Stream mode, the Overview's own switch (one setting). */}
      <StreamModeSwitch />
      {setup && setup.remaining.length > 0 && (
        <Card icon="flag" title="A few steps are left" subtitle="Put your companion on your stream and connect your chat." collapsible={false} aside={<Btn variant="primary" onClick={openSetup}>Finish setting up</Btn>} />
      )}
      <TopicList topics={STREAMER_TOPICS} open={open} onToggle={(id, next) => setOpen((o) => toggled(o, id, next))} />
    </div>
  );
}
