import { useEffect } from 'react';
import { create } from 'zustand';
import type { AlertEvent } from '@nakama/contracts/events';
import { aiState, EMPTY_AI_STATE, pollSpeaking, type AiState } from '../streamer/panels/aiState.ts';
import { alertHistoryReader, appendAlert } from '../streamer/panels/alertFeed.ts';
import { subscribePanelEvents } from '../streamer/panels/panelReads.ts';

/** `unavailable`: the read was refused or malformed. It never reads as "no events". */
export type AlertHistory = 'loading' | 'ready' | 'unavailable';

export interface DashboardState {
  /** Every alert and event the daemon publishes, oldest first, capped by the feed's own limit. */
  alerts: readonly AlertEvent[];
  ai: AiState;
  /** null: the mouth read failed, so it is unknown. */
  speaking: boolean | null;
  connected: boolean;
  history: AlertHistory;
}
export const EMPTY_DASHBOARD: DashboardState = { alerts: [], ai: EMPTY_AI_STATE, speaking: null, connected: false, history: 'loading' };

/** In a store, not the page, so a visit to the gear and back keeps the rows. */
export const useDashboard = create<DashboardState>(() => ({ ...EMPTY_DASHBOARD }));

/**
 * Feeds the store while the window is open, from the sources the Streamer section's Events and AI panels read:
 * subscribe first, then seed from `/api/alerts`, so a window opened mid-stream shows what came before; read the
 * history again at every socket open, the first included, so nothing published before the socket was attached
 * or while it was down is missed (`alertHistoryReader`); poll the mouth. On the way out the
 * live claims are cleared and the rows are kept.
 */
export function useDashboardFeed(): void {
  useEffect(() => {
    const controller = new AbortController();
    const live = () => !controller.signal.aborted;
    const push = (raw: unknown) => useDashboard.setState(s => ({ alerts: appendAlert(s.alerts, raw) }));
    const seed = alertHistoryReader(controller.signal, alerts => alerts.forEach(push),
      available => useDashboard.setState({ history: available ? 'ready' : 'unavailable' }));
    const stopEvents = subscribePanelEvents(raw => {
      if (!live()) return;
      push(raw);
      useDashboard.setState(s => ({ ai: aiState(s.ai, raw) }));
    }, connected => {
      if (!live()) return;
      useDashboard.setState(connected ? { connected } : { connected, ai: EMPTY_AI_STATE });
      if (connected) seed();
    });
    seed();
    const stopPoll = pollSpeaking(speaking => useDashboard.setState({ speaking }), controller.signal);
    return () => {
      controller.abort(); stopEvents(); stopPoll();
      useDashboard.setState({ ai: EMPTY_AI_STATE, speaking: null, connected: false });
    };
  }, []);
}
