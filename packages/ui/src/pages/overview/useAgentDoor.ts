/**
 * The "Connect an agent" place's state: the door's list, read while the daemon is reached and polled so
 * a request appears when an agent asks; Copy (the connect text the door writes, read at the press); Accept and Refuse
 * of a waiting request; and Disconnect. Every call is the door's own route (`api/plugins.ts`).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  acceptRequest, disconnectAgent, getAgentDoor, getConnectText, refuseRequest,
  type AgentDoorView, type AgentGrant, type AgentRequest,
} from '../../api/plugins.ts';
import { afterDisconnect } from './agentStatus.ts';

const POLL_MS = 5000;

export type CopyState = 'idle' | 'copied' | 'failed';

/** Disconnect, then the list as the door now holds it. A refused Disconnect throws and nothing is read as gone. */
export async function disconnectAndRead(
  id: string,
  api: { disconnect: (id: string) => Promise<void>; read: () => Promise<AgentDoorView> },
): Promise<AgentDoorView> {
  await api.disconnect(id);
  return api.read();
}

/** Disconnect asks once: a press on an agent not being confirmed asks; the press on its own confirm acts. */
export function askOnce(confirming: string | null, id: string): 'ask' | 'act' {
  return confirming === id ? 'act' : 'ask';
}

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

export function useAgentDoor(connected: boolean) {
  const [view, setView] = useState<AgentDoorView | null>(null);
  const [open, setOpen] = useState(false);
  const [copy, setCopy] = useState<CopyState>('idle');
  const [connectText, setConnectText] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [left, setLeft] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const alive = useRef(true);

  const read = useCallback(async () => {
    try {
      const next = await getAgentDoor();
      if (alive.current) setView(next);
    } catch {
      // A failed read keeps what was shown; the next poll tries again.
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    if (!connected) return () => { alive.current = false; };
    void read();
    const timer = setInterval(() => void read(), POLL_MS);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, [connected, read]);

  const onCopy = useCallback(async () => {
    setSaid(null);
    let text: string | null = null;
    try {
      text = await getConnectText();
      await navigator.clipboard.writeText(text);
      setConnectText(null);
      setCopy('copied');
    } catch (err) {
      // The text could not reach the clipboard: shown to select by hand. Could not be read at all: said plainly.
      setConnectText(text);
      setCopy(text ? 'failed' : 'idle');
      if (!text) setSaid(message(err, 'The connect text could not be read from Nakama.'));
    }
  }, []);

  const act = useCallback(async (key: string, run: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setSaid(null);
    try {
      await run();
    } catch (err) {
      setSaid(message(err, 'That did not work.'));
    } finally {
      setBusy(null);
      void read();
    }
  }, [busy, read]);

  const onAccept = useCallback((req: AgentRequest) => act(req.id, async () => { await acceptRequest(req.id, req.code); setLeft(null); }), [act]);
  const onRefuse = useCallback((req: AgentRequest) => act(req.id, () => refuseRequest(req.id)), [act]);
  const onDisconnect = useCallback((grant: AgentGrant) => {
    if (askOnce(confirming, grant.id) === 'ask') {
      setSaid(null);
      setConfirming(grant.id);
      return;
    }
    setConfirming(null);
    void act(grant.id, async () => {
      const next = await disconnectAndRead(grant.id, { disconnect: disconnectAgent, read: getAgentDoor });
      // Straight after: the agent is gone from what is shown, whatever the next poll brings.
      setView(afterDisconnect(next, grant.id));
      setLeft(grant.name);
    });
  }, [act, confirming]);

  return {
    view, open, copy, connectText, busy, said, left, confirming,
    onToggle: () => { setOpen((o) => !o); setCopy('idle'); setConnectText(null); },
    onCopy, onAccept, onRefuse, onDisconnect,
    onKeep: () => setConfirming(null),
  };
}
