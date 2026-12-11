import { useEffect, useState } from 'react';
import type { PersonaRuntimeState } from '../../../api/events.ts';
import { fetchSpokenHistory, subscribeSpoken } from '../../../components/spokenFeed.ts';
import { SpokenReplyRow } from '../../chatWindow/SpokenReplyRow.tsx';
import { appendStripUtterance, splitStrip, stripDisplayName, type StripReply } from '../../chatWindow/spokenStrip.ts';
import { usePersonaNames } from '../../chatWindow/useSpokenStrip.ts';
import { MemoryLink } from '../../memory/MemoryLink.tsx';
import { GlanceFacts, GlanceGroup, GlanceNote } from '../glanceParts.tsx';
import { aiState, EMPTY_AI_STATE, mouthLabel, pollSpeaking, type AiState } from './aiState.ts';
import { PANEL_READ_TIMEOUT_MS, subscribePanelEvents } from './panelReads.ts';

/** The AI group's title in At a glance (the AI folds into the top card). */
export const AI_GROUP_TITLE = 'AI';
/** Where the group's facts come from, in plain words. */
export const AI_NOTE = 'Read live while Nakama is connected. What it thinks during a conversation is not reported.';
/** A persona's runtime state, as a person says it. */
const STATE_WORDS: Readonly<Record<PersonaRuntimeState, string>> = { running: 'on', spawning: 'starting', stopped: 'off', error: 'stopped by an error' };

/** The AI's state as facts: its voice, each persona, and the chat replies it is writing. Unknown is said, never guessed. */
export function aiFacts(state: AiState, speaking: boolean | null): Array<{ id: string; label: string; value: string }> {
  const personas = !state.known ? [{ id: 'personas', label: 'Personas', value: 'unknown' }]
    : state.personas.size === 0 ? [{ id: 'personas', label: 'Personas', value: 'none reported' }]
      : [...state.personas].map(([id, status]) => ({ id: `persona.${id}`, label: stripDisplayName(id), value: STATE_WORDS[status] }));
  const replies = state.working.length ? `${state.working.length} being written` : state.known ? 'none being written' : 'unknown';
  return [{ id: 'voice', label: 'Voice', value: mouthLabel(speaking) }, ...personas, { id: 'replies', label: 'Chat replies', value: replies }];
}

export function AiStatus({ state, speaking }: { state: AiState; speaking: boolean | null }) {
  return <div className="flex flex-col gap-2 min-w-0"><GlanceFacts items={aiFacts(state, speaking)} /><GlanceNote>{AI_NOTE}</GlanceNote></div>;
}

/** The spoken replies, newest first; `limit` keeps only the newest few (the glance shows the last one). */
export function SpokenLines({ rows, names, limit }: { rows: readonly StripReply[]; names: ReadonlyMap<string, string>; limit?: number }) {
  const { latest, history } = splitStrip(rows);
  if (!latest) return <GlanceNote>Nothing spoken yet.</GlanceNote>;
  const shown = [latest, ...history].slice(0, limit);
  return <div className="flex flex-col gap-3 min-w-0">{shown.map((reply, index) => <SpokenReplyRow key={reply.replyId}
    reply={reply} name={names.get(reply.personaId) ?? stripDisplayName(undefined)} latest={index === 0} />)}</div>;
}

/**
 * The AI group of At a glance: what the AI is doing now (its voice, its personas, the chat replies it is writing),
 * the last line it said, and the one way into Memory. Its reads run while the glance is open and stop when it folds.
 */
export function AiPanel() {
  const [rows, setRows] = useState<readonly StripReply[]>([]);
  const [state, setState] = useState<AiState>(EMPTY_AI_STATE);
  const [speaking, setSpeaking] = useState<boolean | null>(null);
  const [history, setHistory] = useState('Loading what it said…');
  const names = usePersonaNames(rows);
  useEffect(() => {
    const controller = new AbortController();
    const push = (raw: unknown) => { if (!controller.signal.aborted) setRows(current => appendStripUtterance(current, raw)); };
    const stopSpoken = subscribeSpoken(push);
    const stopState = subscribePanelEvents(raw => setState(current => aiState(current, raw)), connected => {
      if (!connected) setState(EMPTY_AI_STATE);
    });
    const historyController = new AbortController();
    const historyTimeout = setTimeout(() => historyController.abort(), PANEL_READ_TIMEOUT_MS);
    void fetchSpokenHistory({ signal: historyController.signal }).then(items => {
      if (controller.signal.aborted) return;
      items.forEach(push); setHistory('The last line it said, from any source.');
    }).catch(() => { if (!controller.signal.aborted) setHistory('What it said before is unavailable; new lines still appear.'); })
      .finally(() => clearTimeout(historyTimeout));
    const stopPoll = pollSpeaking(setSpeaking, controller.signal);
    return () => { controller.abort(); historyController.abort(); clearTimeout(historyTimeout); stopPoll(); stopSpoken(); stopState(); };
  }, []);
  return <GlanceGroup title={AI_GROUP_TITLE}>
    <AiStatus state={state} speaking={speaking} />
    <GlanceNote>{history}</GlanceNote>
    <SpokenLines rows={rows} names={names} limit={1} />
    <MemoryLink />
  </GlanceGroup>;
}
