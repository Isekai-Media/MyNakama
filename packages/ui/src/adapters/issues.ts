/**
 * Adapter: the app's system issues, and where each one is shown. The kit's rule (SPEC.md, Messaging) is one banner
 * per screen with one action, every other notice behind the bell, and no issue shown twice. That rule is decided
 * here, once, so no screen decides it again: `systemIssues` lists what is wrong now, most pressing first, and
 * `placeIssues` splits a screen's list into its one banner and the bell's notices.
 */
import type { IconName, LinkState, Notice, NoticeSeverity } from '@nakama/kit';
import type { ObsSceneSnapshot } from '../api/obsScenes.ts';
import type { DaemonState } from '../store/connection.ts';

export interface SystemIssue {
  /** Stable while the issue lasts, so a screen can key on it. */
  id: string;
  severity: NoticeSeverity;
  title: string;
  detail: string;
  /** The one thing to press: a label and the app route that fixes it, or, for a fix on the same screen (read the
   *  Settings brain again), the action itself. */
  fix?: { label: string; icon: IconName } & ({ to: string; run?: never } | { run: () => void; to?: never });
  /** A stream link's issue (Streamer.bot, OBS): its banner shows only on the stream's own screens (`streamPlace`). */
  stream?: true;
}

export interface IssuesInput {
  daemon: DaemonState;
  /** The daemon link's last error, in its own words. */
  error: string | null;
  streamerBot: LinkState;
  obs: ObsSceneSnapshot | null;
  /** The streamer profile's surfaces are shown; a desktop install has no stream links to report. */
  streamer: boolean;
  /** Stream mode (`facts.streamingNow`): off, the stream links are meant to be closed, so they raise nothing.
   *  Missing reads on, as before Stream mode was asked. */
  streamingNow?: boolean;
}

const STREAM_SETTINGS = '/settings/streamer';

const OBS_PROBLEM: Partial<Record<NonNullable<ObsSceneSnapshot['problem']>, string>> = {
  'password-needed': 'OBS is asking for its WebSocket password. Add it in Settings, under Streamer.',
  'password-wrong': 'OBS did not accept the saved WebSocket password. Check it in Settings, under Streamer.',
  'not-obs': 'Something other than OBS answered on the OBS port. Check the port in Settings, under Streamer.',
};

/**
 * What is wrong now, most pressing first. Something that is simply off is not an issue: a daemon still connecting,
 * Streamer.bot reconnecting on its own, and OBS not being open all stay on their tiles.
 */
export function systemIssues({ daemon, error, streamerBot, obs, streamer, streamingNow = true }: IssuesInput): SystemIssue[] {
  if (daemon === 'disconnected') {
    // Nothing else can be known while the daemon is away, so nothing else is reported.
    return [{
      id: 'daemon',
      severity: 'action',
      title: 'Nakama is not running in the background',
      detail: `The app cannot reach its daemon${error ? ` (${error})` : ''}. Personas, chat and voice wait until it is back.`,
    }];
  }
  if (daemon !== 'connected' || !streamer || !streamingNow) return [];
  const issues: SystemIssue[] = [];
  if (streamerBot === 'disconnected') {
    issues.push({
      id: 'streamer-bot',
      stream: true,
      severity: 'action',
      title: 'Streamer.bot is not connected',
      detail: 'Chat replies and stream events wait until it connects. Talking to your companion still works.',
      fix: { label: 'Set up', icon: 'link', to: STREAM_SETTINGS },
    });
  }
  const obsProblem = obs?.problem ? OBS_PROBLEM[obs.problem] : undefined;
  if (obsProblem) {
    issues.push({
      id: 'obs',
      stream: true,
      severity: 'attention',
      title: 'OBS is not connected',
      detail: obsProblem,
      fix: { label: 'Open settings', icon: 'settings', to: STREAM_SETTINGS },
    });
  }
  return issues;
}

/** The word a current issue carries as its time: it is true now, not an event that happened. */
const NOW = 'Now';

interface PlacedIssues {
  /** The screen's one banner: the first issue that needs the person to act, or none. */
  banner: SystemIssue | null;
  /** Every other issue, for the bell. The banner's issue is never among them. */
  notices: Notice[];
}

/** The stream's own screens: the Streamer section and Settings › Streamer. Only there does a stream issue take the
 *  banner, never globally; everywhere else it waits behind the bell. */
export function streamPlace(pathname: string): boolean {
  return ['/streamer', '/settings/streamer'].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** One banner at most, the rest behind the bell, nothing twice. Give it the issues in order of urgency. Off the
 *  stream's own screens (`streamPlace` false) a stream issue is never the banner. */
export function placeIssues(issues: readonly SystemIssue[], { streamPlace: onStreamPlace = true }: { streamPlace?: boolean } = {}): PlacedIssues {
  const banner = issues.find((i) => i.severity === 'action' && (!i.stream || onStreamPlace)) ?? null;
  const notices = issues
    .filter((i) => i !== banner)
    .map((i) => ({ id: i.id, severity: i.severity, title: i.title, detail: i.detail, time: NOW }));
  return { banner, notices };
}
