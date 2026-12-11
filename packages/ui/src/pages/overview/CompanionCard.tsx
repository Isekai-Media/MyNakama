import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Btn, Card, CompanionPresence, EmptyState, Icon, PowerControl, Segmented, StatusPill } from '@nakama/kit';
import { personaChoices, POWER_PILL, powerState, pressTurnsOn } from '../../adapters/power.ts';
import { setEnabled } from '../../lib/personaPower.ts';
import { useCompanionPicture } from '../../hooks/useCompanionPicture.ts';
import { useConnection } from '../../store/connection.ts';
import { usePersonas } from '../../store/personas.ts';
import { useRuntime } from '../../store/runtime.ts';
import { OPEN_CHAT_LABEL } from '../../components/OpenChatButton.tsx';
import { openChatTarget, startTarget } from './companionDoors.ts';
import { useDefaultPersona } from '../personas/defaultPersona.ts';
import { useStreamerFacts } from '../../shell/useStreamerFacts.ts';
import { StreamModeSwitch } from './StreamModeSwitch.tsx';

/**
 * Your companion: the chosen companion's picture (asleep until a persona runs, awake once one does, by the one rule in
 * hooks/useCompanionPicture.ts that the side rail reads too), the persona the power control holds, and the one control that
 * turns it on or off. Turning one on turns the others off (the daemon's rule), so the list is read again after
 * either outcome (lib/personaPower.ts).
 * The persona it holds is the default one unless one runs or the user picked another here.
 * Under it: "Open chat", the CLI page of the persona that runs, else the one the card holds, so a user
 * with no voice can type to it; and, for a user with streamer set up, the Stream mode switch.
 */
/** The card's line, for everyone and for a streamer. Draft wording. */
const COMPANION_SUBTITLE = 'Choose a persona and start your AI companion.';
const COMPANION_SUBTITLE_STREAMER = 'Choose a persona and start your AI companion for the stream.';

export function CompanionCard({ connected, className }: { connected: boolean; className: string }) {
  const navigate = useNavigate();
  const order = usePersonas((s) => s.order);
  const byId = usePersonas((s) => s.byId);
  const loading = usePersonas((s) => s.loading);
  const listError = usePersonas((s) => s.error);
  const refresh = usePersonas((s) => s.refresh);
  const update = usePersonas((s) => s.update);
  const runtime = useRuntime((s) => s.byId);
  const picture = useCompanionPicture();
  const counts = useConnection((s) => s.health?.personas);
  // The default persona: read again whenever the list changes, the same read as the Personas badge.
  const defaultPersona = useDefaultPersona(order.join(','), refresh);
  const { setUp } = useStreamerFacts();

  const [picked, setPicked] = useState<string | null>(null);
  const [pending, setPending] = useState<'on' | 'off' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const id = startTarget(order, byId, runtime, picked, defaultPersona.id);
  const persona = id ? byId[id] : undefined;
  const state = powerState(id ? runtime[id]?.state : undefined, pending === 'on');

  const press = () => {
    if (!id || busy.current) return;
    const on = pressTurnsOn(state);
    busy.current = true;
    setPending(on ? 'on' : 'off');
    setError(null);
    void setEnabled(id, on, { update, refresh })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : `The persona did not ${on ? 'start' : 'stop'}.`))
      .finally(() => {
        busy.current = false;
        setPending(null);
      });
  };

  const chatAt = openChatTarget(order, runtime, id);
  const said = error ?? listError ?? (state === 'error' && id ? runtime[id]?.detail : undefined);

  return (
    <Card
      icon="paw"
      title="Your companion"
      subtitle={setUp ? COMPANION_SUBTITLE_STREAMER : COMPANION_SUBTITLE}
      aside={persona && <StatusPill {...POWER_PILL[state]} />}
      loading={loading && order.length === 0}
      className={className}
    >
      {!persona && !connected ? (
        // Whether a persona exists is not known while the daemon is away, so the card never says there is none.
        <EmptyState icon="monitor" title="Waiting for Nakama" body="Your companion shows here once the app reaches its daemon." />
      ) : !persona ? (
        <EmptyState
          icon="userPlus"
          title="No persona yet"
          body="A persona is your companion's personality and settings. Create one to start."
          action={<Btn variant="primary" icon={<Icon name="plus" />} onClick={() => navigate('/personas')}>Create a persona</Btn>}
        />
      ) : (
        <div className="flex flex-col sm:flex-row gap-6">
          <span className="sm:w-1/2">
            <CompanionPresence companion={picture.companion ?? persona.id} name={picture.name ?? persona.displayName} awake={picture.awake} />
          </span>
          <div className="flex flex-col gap-4 flex-1 min-w-0">
            <Segmented
              label="Persona"
              choices={personaChoices(order, byId, id)}
              value={persona.id}
              isDefault={false}
              onPick={(next) => { setPicked(next); setError(null); }}
            />
            {counts && (
              <span className="text-caption text-ink-muted">
                {counts.running} running · {counts.enabled} enabled · {counts.total} total
              </span>
            )}
            {pending === 'off' && <span role="status" className="text-caption text-ink-muted">Stopping {persona.displayName}: waiting for its CLIs.</span>}
            {said && <span role="alert" className="text-caption text-action">{said}</span>}
            <span className="mt-auto flex flex-col gap-2">
              <PowerControl state={state} subject={persona.displayName} full onPress={press} />
              <Btn variant="quiet" icon={<Icon name="users" />} onClick={() => navigate('/personas')}>All personas</Btn>
            </span>
          </div>
        </div>
      )}
      {persona && (
        <div data-companion-doors className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {chatAt && <Btn variant="secondary" icon={<Icon name="chat" />} onClick={() => navigate(chatAt)}>{OPEN_CHAT_LABEL}</Btn>}
          <StreamModeSwitch />
        </div>
      )}
    </Card>
  );
}
