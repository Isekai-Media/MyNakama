import { useEffect } from 'react';
import type { DaemonEvent } from '../api/events.ts';
import { daemonWsUrl, fullFeedUrl, needsSocketTicket } from '../lib/daemon.ts';
import { useRuntime } from '../store/runtime.ts';
import { useWarmup } from '../store/warmup.ts';
import { usePersonas } from '../store/personas.ts';
import { useLifecycle } from '../store/lifecycle.ts';
import { useChat } from '../store/chat.ts';
import { useReplies } from '../store/replies.ts';
import { useAvatar } from '../store/avatar.ts';
import { useChatOverlay } from '../store/chatOverlay.ts';
import { useChatWindow } from '../store/chatWindow.ts';
import { refreshPanel } from '../store/panelRecovery.ts';
import { useProfile } from '../store/profile.ts';
import { afterProfileChanged } from '../lib/profile.ts';
import { useStreamerSetup } from '../store/streamerSetup.ts';
import { useSettings } from '../store/settings.ts';
import { useConnectorHealth } from '../store/connectorHealth.ts';

let socket: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let hasConnected = false;
/** What each mounted user listens for: a list of event types, or null for the whole bus. */
const consumers: Array<readonly string[] | null> = [];
let socketPath = '';
/** Bumped by every connect and by the last unmount: a ticket that comes back for an older one opens nothing. */
let generation = 0;
/** The path whose ticket is being minted, so a second user mounting meanwhile does not mint a second. */
let mintingPath: string | null = null;

/**
 * The one socket's path: the plain `/ws` while any user needs the whole bus (the app's own windows), else
 * `/ws?only=` with the union of the lists (the OBS chat page), so a page outside the app hears only what it shows.
 */
function wantedPath(): string {
  if (consumers.some(c => c === null)) return '/ws';
  return '/ws?only=' + [...new Set(consumers.flatMap(c => c ?? []))].sort().join(',');
}

const RECONNECT_INITIAL_MS = 500;
const RECONNECT_MAX_MS = 10_000;

function connect(attempt = 0): void {
  const path = wantedPath();
  const live = socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING);
  if ((live && socketPath === path) || mintingPath === path) return;
  if (socket) {
    // The users changed what the socket must carry: drop the old one first, so its late frames and close are ignored.
    const old = socket;
    socket = null;
    old.close();
  }
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  const gen = ++generation;
  mintingPath = null;
  // The window that holds the panel proof opens the feed on a fresh one-use ticket, every connect and every reconnect;
  // elsewhere (the OBS chat page in a browser) the socket opens at once, as before.
  if (needsSocketTicket()) {
    mintingPath = path;
    void fullFeedUrl(path).then(url => {
      if (gen !== generation || consumers.length === 0) return;
      mintingPath = null;
      openSocket(url, path, attempt);
    });
    return;
  }
  openSocket(daemonWsUrl(path), path, attempt);
}

function openSocket(url: string, path: string, attempt: number): void {
  const ws = new WebSocket(url);
  socket = ws;
  socketPath = path;
  let opened = false;

  ws.addEventListener('open', () => {
    if (socket !== ws || consumers.length === 0 || opened) return;
    opened = true;
    if (hasConnected) void refreshPanel();
    hasConnected = true;
  });

  ws.addEventListener('message', (e) => {
    if (socket !== ws) return;
    let event: DaemonEvent;
    try {
      event = JSON.parse(typeof e.data === 'string' ? e.data : '') as DaemonEvent;
    } catch {
      return;
    }
    handle(event);
  });

  ws.addEventListener('close', () => {
    if (socket !== ws) return;
    socket = null;
    if (consumers.length === 0) return;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_INITIAL_MS * 2 ** attempt);
    reconnectTimer = setTimeout(() => connect(attempt + 1), delay);
  });

  ws.addEventListener('error', () => {
    // close will fire too — backoff there.
  });
}

function handle(event: DaemonEvent): void {
  switch (event.type) {
    case 'hello':
      void useChat.getState().refreshVisibility();
      useChatOverlay.getState().setSettings(event.chatOverlay);
      useChatWindow.getState().setSettings(event.chatWindow);
      // A narrowed socket's hello (`/ws?only=`) carries no persona or connector state: leave those stores alone.
      if (event.personas) {
        useRuntime.getState().setMany(event.personas);
        useWarmup.getState().setAll(event.warmups);
      }
      if (event.sbState) useChat.getState().setSbState(event.sbState);
      break;
    case 'chat.overlay.settings':
      useChatOverlay.getState().setSettings(event.settings);
      break;
    case 'chat.window.settings':
      useChatWindow.getState().setSettings(event.settings);
      break;
    case 'persona.state':
      useRuntime.getState().setOne(event.personaId, {
        state: event.state,
        detail: event.detail,
        pid: event.pid,
      });
      break;
    case 'persona.warmup':
      useWarmup.getState().apply(event);
      break;
    case 'persona.lifecycle':
      useLifecycle.getState().push(event.personaId, event.entry);
      break;
    case 'persona.config':
      void usePersonas.getState().refresh();
      if (event.reason === 'deleted') {
        useRuntime.getState().forget(event.personaId);
        useLifecycle.getState().forget(event.personaId);
      }
      break;
    case 'sb.connection':
      useChat.getState().setSbState(event.state);
      break;
    case 'connector.health':
      useConnectorHealth.getState().apply(event.health);
      break;
    case 'chat.message':
      useChat.getState().push(event.chat);
      break;
    case 'chat.hidden':
      useChat.getState().hide(event);
      break;
    case 'chat.restored':
      useChat.getState().restore(event);
      break;
    case 'reply.working':
    case 'reply.draft':
    case 'reply.skipped':
    case 'reply.sent':
    case 'reply.failed':
      useReplies.getState().push(event);
      break;
    case 'avatar.diag':
      useAvatar.getState().push(event.entry);
      break;
    case 'profile.changed': {
      // The event carries the facts: laid over the last answer, a streaming flip lands with no re-read.
      const next = afterProfileChanged(useProfile.getState().snapshot, event);
      if (next) useProfile.setState({ profile: event.profile, snapshot: next });
      else useProfile.getState().setProfile(event.profile);
      // The switch may have made the streamer setup due (desktop C5): read it again so the gate shows it live.
      void useStreamerSetup.getState().load();
      break;
    }
    case 'companion.prefs':
      useSettings.getState().applyCompanion(event.prefs);
      break;
    case 'companion.live':
      useSettings.getState().applyLive(event.live);
      break;
  }
}

/**
 * Mount-once hook: opens a single shared /ws connection for the whole app and
 * routes events into the runtime + personas stores. Reference-counted so the
 * connection lives only while at least one component cares.
 *
 * `only` names the event types a page renders; a page outside the app (the OBS chat page) passes it and hears nothing
 * else. Without it the user takes the whole bus, which the app's own windows need.
 */
export function useDaemonWs(only?: readonly string[]): void {
  const key = only ? [...only].sort().join(',') : null;
  useEffect(() => {
    const entry = key === null ? null : key.split(',').filter(Boolean);
    consumers.push(entry);
    connect();
    return () => {
      consumers.splice(consumers.indexOf(entry), 1);
      if (consumers.length === 0) {
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = null;
        socket?.close();
        socket = null;
        socketPath = '';
        hasConnected = false;
        generation++;
        mintingPath = null;
      } else {
        connect();
      }
    };
  }, [key]);
}
