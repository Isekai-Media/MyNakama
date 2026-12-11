import { systemIssues, type SystemIssue } from '../adapters/issues.ts';
import { streamerBotLink } from '../adapters/links.ts';
import { useScreenshotNotice } from '../pages/settings/panels/screenshotNotice.ts';
import { useConnection } from '../store/connection.ts';
import { useObsScene } from '../store/obsScene.ts';
import { useModule } from './useModule.ts';
import { useStreamerFacts } from './useStreamerFacts.ts';

/** The stream links the banner reports on: Streamer.bot and OBS. */
const STREAM_LINKS = ['streamer-bot', 'obs-overlay'] as const;

/** What is wrong with the app's links right now, most pressing first: the stores read, the adapter asked. */
export function useSystemIssues(): SystemIssue[] {
  const daemon = useConnection((s) => s.daemon);
  const health = useConnection((s) => s.health);
  const error = useConnection((s) => s.lastError);
  const obs = useObsScene((s) => s.snapshot);
  const streamLinks = useModule(STREAM_LINKS);
  // Stream mode: off, the stream links are closed on purpose and raise nothing.
  const { streamingNow } = useStreamerFacts();
  // The first-screenshot notice (the OBS screenshots): a hook, so it is called unconditionally, after the others.
  const screenshotNotice = useScreenshotNotice(daemon === 'connected');
  return [
    ...systemIssues({
      daemon,
      error,
      streamerBot: streamerBotLink(daemon, health).state,
      obs,
      streamer: streamLinks,
      streamingNow,
    }),
    ...screenshotNotice,
  ];
}
