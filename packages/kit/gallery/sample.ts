/**
 * Sample data for the gallery and the mock screens, in the kit's own prop types (shaped after Nakama's, SPEC.md,
 * Adoption notes). Nothing here is real: names are marked sample, times are fixed.
 */
import type { ChatPlatform, ChatRoute } from '../src/components/ChatLine.tsx';
import type { AlertKind, EventUrgency } from '../src/components/EventRow.tsx';
import type { LinkState } from '../src/components/ConnectionTile.tsx';
import type { NavItem } from '../src/components/NavRail.tsx';
import type { Notice } from '../src/components/NotificationDrawer.tsx';
import type { PersonaFacts } from '../src/components/PersonaCard.tsx';
import type { RuntimeState } from '../src/components/PowerControl.tsx';
import type { ReadinessItem } from '../src/components/ReadinessChecklist.tsx';
import type { SeatStep, SpoolSeat, VoiceSpool } from '../src/components/StepProgress.tsx';
import type { IconName } from '../src/components/icons.tsx';
import type { CompanionId } from '../src/art/companions.ts';

/** 12:03 on a fixed sample day, so every capture reads the same. */
export const T0 = new Date(2026, 10, 18, 12, 3).getTime();
const MIN = 60_000;

export const NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: 'home' },
  { id: 'personas', label: 'Personas', icon: 'users' },
  { id: 'streamer', label: 'Streamer', icon: 'broadcast' },
  { id: 'memory', label: 'Memory', icon: 'layers' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

export const LINKS: Array<{ icon: IconName; name: string; detail: string; state: LinkState }> = [
  { icon: 'monitor', name: 'App', detail: 'Nakama daemon', state: 'connected' },
  { icon: 'link', name: 'Streamer.bot', detail: 'Stream integration', state: 'disconnected' },
  { icon: 'video', name: 'OBS', detail: 'Broadcast software', state: 'unknown' },
];

export const NOTICES: Notice[] = [
  { id: 'n1', severity: 'action', title: 'Streamer.bot disconnected', detail: 'Chat replies and stream events wait until it reconnects.', time: 'Just now' },
  { id: 'n2', severity: 'attention', title: 'OBS WebSocket unreachable', detail: 'The OBS read is paused; the overlay still draws.', time: '2 min ago' },
  { id: 'n3', severity: 'info', title: 'Companion build updated', detail: 'Now running v0.1.0 (sample).', time: '8 min ago', read: true },
];

export interface SamplePersona {
  persona: PersonaFacts;
  companion: CompanionId;
  state: RuntimeState;
  seats: SpoolSeat[];
  voice: VoiceSpool;
  micOn: boolean;
}

export const PERSONAS: SamplePersona[] = [
  {
    persona: { id: 'tovar', displayName: 'Tovar (sample)', cli: { command: 'claude' }, cooldowns: { perPersonaSeconds: 45 }, filters: { respondToMentions: ['tovar', 'dragon'] } },
    companion: 'dragon',
    state: 'running',
    seats: seatsAt('ready', 'ready', 'briefed'),
    voice: 'waiting',
    micOn: true,
  },
  {
    persona: { id: 'ember', displayName: 'Ember (sample)', cli: { command: 'codex' }, cooldowns: { perPersonaSeconds: 30 }, filters: { respondToMentions: ['ember', 'fox'] } },
    companion: 'fox',
    state: 'stopped',
    seats: seatsAt(null, null, null),
    voice: 'off',
    micOn: false,
  },
];

/** The three seats a companion comes up with (Nakama's brain topology), each at a SeatStep; null: not reported yet. */
export const HELPERS: Array<{ id: string; icon: IconName; title: string; detail: string; step: SeatStep | null }> = [
  { id: 'brain', icon: 'mic', title: 'Brain', detail: 'Hears you and decides what the companion does', step: 'ready' },
  { id: 'chat', icon: 'chat', title: 'Chat', detail: 'Reads chat and alerts and drafts the replies', step: 'briefed' },
  { id: 'data', icon: 'layers', title: 'Data Scientist', detail: 'Keeps the record of viewers and sessions', step: null },
];

/** The three seats at the given steps, in order (Brain, Chat, Data Scientist); the Brain waits for the voice. */
export function seatsAt(brain: SeatStep | null, chat: SeatStep | null, data: SeatStep | null): SpoolSeat[] {
  return [
    { id: 'brain', label: 'Brain', step: brain, waitsForVoice: true },
    { id: 'chat', label: 'Chat', step: chat },
    { id: 'data', label: 'Data Scientist', step: data },
  ];
}

export const CHAT: Array<{ id: string; displayName: string; platform: ChatPlatform; message: string; ts: number; route: ChatRoute; reason?: string }> = [
  { id: 'c1', displayName: 'PixelHaze (sample)', platform: 'twitch', message: 'This build is looking so good!', ts: T0, route: 'spoken' },
  { id: 'c2', displayName: 'LumaFox (sample)', platform: 'youtube', message: 'Love the new UI, the dragon is perfect', ts: T0 + MIN, route: 'held', reason: 'held_for_review' },
  { id: 'c3', displayName: 'RookTTV (sample)', platform: 'kick', message: 'Are you adding more voice options soon?', ts: T0 + 2 * MIN, route: 'working' },
  { id: 'c4', displayName: 'spam_bot_42 (sample)', platform: 'twitch', message: 'buy followers at example dot com', ts: T0 + 2 * MIN, route: 'dropped', reason: 'bare-link' },
];

export const EVENTS: Array<{ id: string; kind: AlertKind; user: string; platform: ChatPlatform; detail?: string; time: string; urgency: EventUrgency; test?: boolean }> = [
  { id: 'e1', kind: 'raid', user: 'NightOwl (sample)', platform: 'twitch', detail: '42 viewers', time: '12:05', urgency: 'now' },
  { id: 'e2', kind: 'resub', user: 'PixelHaze (sample)', platform: 'twitch', detail: '5 months', time: '12:04', urgency: 'queued' },
  { id: 'e3', kind: 'follow', user: 'NewFriend (sample)', platform: 'youtube', time: '12:01', urgency: 'noted', test: true },
];

export const READINESS: ReadinessItem[] = [
  { id: 'daemon', label: 'Daemon', detail: 'Connected', state: 'ok' },
  { id: 'sb', label: 'Streamer.bot', detail: 'Disconnected', state: 'blocked' },
  { id: 'persona', label: 'Persona', detail: '1 of 2 on', state: 'ok' },
  { id: 'obs', label: 'OBS', detail: 'Not checked', state: 'attention' },
];

export const PLATFORM_CHIPS: Array<{ id: 'all' | ChatPlatform; label: string; count: number }> = [
  { id: 'all', label: 'All', count: 4 },
  { id: 'twitch', label: 'Twitch', count: 2 },
  { id: 'youtube', label: 'YouTube', count: 1 },
  { id: 'kick', label: 'Kick', count: 1 },
];
