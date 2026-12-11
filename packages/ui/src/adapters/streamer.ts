/**
 * The Streamer screen's words: what its cards' kit components show, from what the daemon said. Pure; the screen
 * reads the stores and the reads and passes them in. The chat line's route is `chatRoute.ts`.
 */
import type { Tone } from '@nakama/kit';
import type { AlertEvent } from '@nakama/contracts/events';
import type { ChatEvent, ChatPlatform } from '../api/events.ts';
import type { DaemonState } from '../store/connection.ts';
import type { GlanceData } from '../pages/streamer/glanceData.ts';
import type { LoadView } from '../pages/brainLoad/loadView.ts';

export interface Fact { id: string; label: string; value: string }
interface Pill { tone: Tone; label: string }

export const UNKNOWN = 'unknown';
const PLATFORMS = [{ id: 'twitch', label: 'Twitch' }, { id: 'youtube', label: 'YouTube' }, { id: 'kick', label: 'Kick' }] as const;

// ── Chat ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type SbState = 'connected' | 'disconnected' | 'reconnecting';

/** The filter chips over the chat, each with how many buffered lines it holds. */
export function platformChips(events: readonly Pick<ChatEvent, 'platform'>[]): Array<{ id: ChatPlatform | 'all'; label: string; count: number }> {
  return [
    { id: 'all', label: 'All', count: events.length },
    ...PLATFORMS.map(({ id, label }) => ({ id, label, count: events.filter((e) => e.platform === id).length })),
  ];
}

export const SB_PILL: Record<SbState, Pill> = {
  connected: { tone: 'ok', label: 'Streamer.bot connected' },
  reconnecting: { tone: 'loading', label: 'Streamer.bot reconnecting' },
  disconnected: { tone: 'warning', label: 'Streamer.bot disconnected' },
};

export const CHAT_SETUP_DOC = 'See docs/engine/STREAMER_BOT_SETUP.md for the full walkthrough.';

/** What the chat card says with no line yet, by Streamer.bot's state. With the daemon away nothing is known: it waits. */
export function chatEmpty(sb: SbState, daemon: DaemonState = 'connected'): { title: string; body: string } {
  if (daemon !== 'connected') return { title: 'Waiting for Nakama', body: 'Chat lines show here once the app reaches its daemon again.' };
  return {
    title: 'No chat events yet.',
    body: sb === 'connected'
      ? 'Streamer.bot is connected. Once a viewer posts in any platform Nakama is subscribed to, the message will show up here in real time.'
      : sb === 'reconnecting'
        ? "Trying to reach Streamer.bot's WebSocket server. Make sure it's enabled in Streamer.bot → Servers/Clients → WebSocket Server."
        : 'Streamer.bot is not connected. Configure its WebSocket server and Nakama will reconnect automatically — no daemon restart needed.',
  };
}

export const TEST_EVENT_HINT = 'Injects a synthetic chat event into Nakama for verifying this feed. '
  + 'Does NOT post to Twitch / YouTube / Kick.';

// ── Events ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const PLATFORM_NAMES = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', unknown: 'Unknown platform' } as const;

/** One alert as the kit's `EventRow`: its word, platform, amount and tier as the detail; no urgency (the app does
 *  not know the reaction policy yet). `word` is the app's vocabulary (`alertFeed.ts` `alertWord`). */
export function eventRowProps(event: AlertEvent, word: string, time: string) {
  const parts: string[] = [`${word} on ${PLATFORM_NAMES[event.platform]}`];
  if (typeof event.params?.amount === 'number' && Number.isFinite(event.params.amount)) parts.push(`Amount: ${event.params.amount}`);
  if (typeof event.params?.tier === 'string') parts.push(event.params.tier);
  return { kind: event.kind, user: event.user, platform: event.platform, detail: parts.join(' · '), time, test: event.test === true };
}

// ── The load line ───────────────────────────────────────────────────────────────────────────────────────────────

const LOAD_PILL: Record<LoadView['status'], Pill> = {
  loading: { tone: 'loading', label: 'Loading' },
  ready: { tone: 'ok', label: 'Ready' },
  holding: { tone: 'warning', label: 'Held up' },
  unknown: { tone: 'idle', label: 'Unknown' },
};
export const loadPill = (view: LoadView): Pill => LOAD_PILL[view.status];

// ── At a glance ─────────────────────────────────────────────────────────────────────────────────────────────────

interface GlanceView {
  platforms: Fact[];
  /** Streamer.bot's subscription warning, said as plain text. */
  warning?: string;
  chatLines: Fact[];
  chatNote: string;
  daemon: Fact[];
  /** The OBS read in one sentence, when there are no sources to list. */
  obsNote?: string;
  obsSources: Fact[];
  build: Fact[];
}

function obsRead(obs: GlanceData['obs']): { note?: string; sources: Fact[] } {
  if (!obs) return { note: UNKNOWN, sources: [] };
  if (obs.state === 'unreachable') return { note: `OBS WebSocket off or unreachable — ${UNKNOWN}.`, sources: [] };
  if (obs.state === 'password-needed' || obs.state === 'password-wrong') return { note: `OBS password ${obs.state === 'password-needed' ? 'needed' : 'refused'} — ${UNKNOWN}.`, sources: [] };
  if (obs.state === 'not-obs') return { note: `OBS did not answer — ${UNKNOWN}.`, sources: [] };
  if (!obs.overlaySources) return { note: UNKNOWN, sources: [] };
  if (obs.overlaySources.length === 0) return { note: 'No Nakama overlay sources found.', sources: [] };
  return {
    sources: obs.overlaySources.map((s) => ({
      id: s.name, label: s.name, value: `${s.answers === null ? UNKNOWN : s.answers ? 'answers' : 'not answering'} · ${s.url}`,
    })),
  };
}

/** The last read, as facts. While the daemon is not connected every last-read fact is unknown: never stale. */
export function glanceView(lastRead: GlanceData, daemon: DaemonState, historyLimit: number, when: (ts: number) => string): GlanceView {
  const data = daemon === 'connected' ? lastRead : {};
  const events = data.chat?.events;
  const obs = obsRead(data.obs);
  return {
    platforms: PLATFORMS.map(({ id, label }) => ({ id, label, value: data.platforms?.answered ? data.platforms.platforms[id] : UNKNOWN })),
    ...(data.platforms?.subscriptionWarning ? { warning: data.platforms.subscriptionWarning } : {}),
    chatLines: PLATFORMS.map(({ id, label }) => ({ id, label, value: events ? String(events.filter((e) => e.platform === id).length) : UNKNOWN })),
    chatNote: `Since the retained history starts${events?.length ? ` (${when(Math.min(...events.map((e) => e.ts)))})` : ''}. `
      + `Up to ${historyLimit} recent lines, including test events; not a stream total.`,
    daemon: [
      { id: 'health', label: 'Health', value: data.health?.ok && daemon === 'connected' ? 'healthy' : UNKNOWN },
      { id: 'connection', label: 'Connection', value: daemon },
    ],
    ...(obs.note ? { obsNote: obs.note } : {}),
    obsSources: obs.sources,
    build: [
      { id: 'version', label: 'Version', value: data.health?.version ?? UNKNOWN },
      { id: 'commit', label: 'Commit', value: data.health?.commit ?? UNKNOWN },
      { id: 'species', label: 'Chosen species', value: data.species ? data.species.chosen ?? 'none chosen' : UNKNOWN },
    ],
  };
}

/** The closed glance card's line (test round 2026-11-23, F5): the few things worth a look, each a pill whose colour
 *  matches its words. While the daemon is away nothing is known, and it says only that. */
export function glanceSummary(lastRead: GlanceData, daemon: DaemonState): Array<{ id: string; tone: Tone; label: string }> {
  if (daemon !== 'connected') return [{ id: 'daemon', tone: 'warning', label: 'Nakama not connected' }];
  const pills: Array<{ id: string; tone: Tone; label: string }> = [
    lastRead.health?.ok ? { id: 'daemon', tone: 'ok', label: 'Daemon healthy' } : { id: 'daemon', tone: 'idle', label: `Daemon ${UNKNOWN}` },
  ];
  if (!lastRead.platforms?.answered) pills.push({ id: 'platforms', tone: 'idle', label: `Platforms ${UNKNOWN}` });
  else for (const { id, label } of PLATFORMS) {
    const state = lastRead.platforms.platforms[id];
    pills.push({ id, tone: state === 'connected' ? 'ok' : 'idle', label: state === 'connected' ? label : `${label} ${state}` });
  }
  const sources = lastRead.obs?.overlaySources;
  const answering = sources?.filter((s) => s.answers).length ?? 0;
  if (!sources) pills.push({ id: 'obs', tone: 'idle', label: `OBS ${UNKNOWN}` });
  else if (sources.length === 0) pills.push({ id: 'obs', tone: 'warning', label: 'No OBS overlay source' });
  else pills.push({ id: 'obs', tone: answering === sources.length ? 'ok' : 'warning', label: `OBS ${answering} of ${sources.length} answering` });
  const lines = lastRead.chat?.events.length;
  if (lines !== undefined) pills.push({ id: 'chat', tone: 'idle', label: `${lines} chat ${lines === 1 ? 'line' : 'lines'}` });
  return pills;
}

// ── Listen ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where one persona's read-aloud plays, in words. `editor` marks the one answer that is fixed in the persona's
 *  settings (the screen links it there). */
export function listenDestination(input: {
  daemon: DaemonState;
  control: { mode: string; error: string | null } | null;
  running: boolean;
  readAloud: boolean;
  playing: string;
}): { text: string; editor?: true } {
  const { daemon, control, running, readAloud, playing } = input;
  if (daemon !== 'connected' || !control) return { text: 'nowhere — connection unknown' };
  if (!running) return { text: 'nowhere — persona is off or not ready' };
  if (!readAloud) return { text: 'read-aloud disabled in persona settings', editor: true };
  if (control.error) return { text: 'nowhere — voice unavailable' };
  if (control.mode !== 'on') return { text: `nowhere — voice ${control.mode}` };
  return { text: playing };
}
