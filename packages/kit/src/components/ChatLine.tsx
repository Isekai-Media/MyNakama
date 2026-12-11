import type { ReactNode } from 'react';
import { StatusPill } from './StatusPill.tsx';
import type { Tone } from './tone.ts';

/** The platforms a chat line comes from: the same four values as Nakama's `ChatPlatform`. */
export type ChatPlatform = 'twitch' | 'youtube' | 'kick' | 'unknown';

/**
 * Where a chat line went (slice D), read in Nakama from the `reply.*` events of its chatId and `chat.hidden`:
 * `working` (reply.working, or a draft not yet sent), `posted` (reply.sent: Streamer.bot posted the answer),
 * `spoken` (a `voice_only` skip: the answer was said, not posted), `held` (skipped as held_for_review), `dropped`
 * (any other skip, or reply.failed; `reason` says why), `hidden` (hidden from the desk and the picture), `seen`
 * (no reply event).
 */
export type ChatRoute = 'seen' | 'working' | 'posted' | 'spoken' | 'held' | 'dropped' | 'hidden';

export const ROUTE: Record<ChatRoute, { tone: Tone; label: string }> = {
  seen: { tone: 'idle', label: 'Seen' },
  working: { tone: 'loading', label: 'Thinking' },
  posted: { tone: 'ok', label: 'Posted' },
  spoken: { tone: 'ok', label: 'Spoken' },
  held: { tone: 'warning', label: 'Held' },
  dropped: { tone: 'idle', label: 'Dropped' },
  hidden: { tone: 'idle', label: 'Hidden' },
};

export const CHAT_ROUTES = Object.keys(ROUTE) as ChatRoute[];

const PLATFORM: Record<ChatPlatform, { short: string; label: string }> = {
  twitch: { short: 'Tw', label: 'Twitch' },
  youtube: { short: 'YT', label: 'YouTube' },
  kick: { short: 'K', label: 'Kick' },
  unknown: { short: '?', label: 'Unknown platform' },
};

/** A clock time for a line, from its epoch ms. */
export function lineTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The route as a tag, alone (the chat CLI's window shows it beside its own line). `reason` is its tooltip. */
export function RouteTag({ route, reason }: { route: ChatRoute; reason?: string }) {
  const r = ROUTE[route];
  return (
    <span data-kit="route-tag" data-route={route} title={reason}>
      <StatusPill tone={r.tone} label={r.label} />
    </span>
  );
}

/**
 * One chat message as the desk shows it, with the field names of Nakama's `ChatEvent` (displayName, platform,
 * message, ts) and where the companion routed it. A dropped line is dimmed, never hidden. `reply` is the answer the
 * route carried (who answered, in what words); `flags` are short advisory words (Bare link, Bot); `actions` are the
 * line's own controls (hide, moderate), under it.
 */
export function ChatLine({ displayName, platform, message, ts, route, reason, reply, flags, actions }: {
  displayName: string;
  platform: ChatPlatform;
  message: string;
  ts: number;
  route: ChatRoute;
  reason?: string;
  reply?: { by: string; text: string };
  flags?: readonly string[];
  actions?: ReactNode;
}) {
  const p = PLATFORM[platform];
  return (
    <div data-kit="chat-line" data-route={route} className={`flex items-start gap-3 py-2 ${route === 'dropped' ? 'opacity-60' : ''}`}>
      <span
        title={p.label}
        aria-label={p.label}
        className="shrink-0 size-8 rounded-pill bg-surface-raised border border-line text-caption font-semibold text-ink-muted flex items-center justify-center"
      >
        {p.short}
      </span>
      <span className="flex flex-col flex-1 min-w-0 gap-1">
        <span className="flex items-baseline gap-2 min-w-0">
          <span className="text-body font-semibold text-ink truncate">{displayName}</span>
          <span className="text-caption text-ink-muted ml-auto shrink-0">{lineTime(ts)}</span>
        </span>
        <span className="text-body text-ink break-words">{message}</span>
        {flags && flags.length > 0 && (
          <span className="flex flex-wrap gap-1">{flags.map((f) => <StatusPill key={f} tone="idle" label={f} dot={false} />)}</span>
        )}
        {reply && (
          <span data-kit="chat-reply" className="text-caption text-ink-muted break-words border-l-2 border-accent/50 pl-2">
            <span className="font-semibold text-ink">{reply.by}</span> {reply.text}
          </span>
        )}
        {actions && <span className="flex flex-wrap items-center gap-2">{actions}</span>}
      </span>
      <span className="shrink-0 self-start"><RouteTag route={route} reason={reason} /></span>
    </div>
  );
}
