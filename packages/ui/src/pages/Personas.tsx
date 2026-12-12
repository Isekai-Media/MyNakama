import { useEffect, useRef, useState } from 'react';
import { Btn, EmptyState, StatusPill } from '@nakama/kit';
import { usePersonas } from '../store/personas.ts';
import { useSettings } from '../store/settings.ts';
import { useSpecies } from '../store/species.ts';
import { useConnection } from '../store/connection.ts';
import { createPersona } from '../api/personas.ts';
import { chooseSpecies } from '../api/species.ts';
import { useSettingsBrain } from '../store/settingsBrain.ts';
import type { SystemIssue } from '../adapters/issues.ts';
import { AppPage } from '../shell/AppPage.tsx';
import { useBrainLoadState } from './brainLoad/useBrainLoad.ts';
import { useStreamerFacts } from '../shell/useStreamerFacts.ts';
import { NewPersonaCard } from './personas/NewPersonaCard.tsx';
import { PersonaTile } from './personas/PersonaTile.tsx';
import { useDefaultPersona } from './personas/defaultPersona.ts';
import { NewPersonaWizard } from './personas/wizard/NewPersonaWizard.tsx';
import type { ConfirmDeps } from './personas/wizard/draft.ts';
import { setEnabled } from '../lib/personaPower.ts';
import { MicInstallNotice } from '../voice/micRule.tsx';
import { personaShownName } from '../hooks/usePersonaNameMap.ts';

/** The page with no persona at all: nothing ships with Nakama, so a first one is the user's own to make. Draft
 *  wording. */
export const NO_PERSONAS = {
  title: 'No personas yet',
  body: "A persona is your companion's character: its name, how it talks and the brain it thinks with. Make your first one to begin.",
  action: 'Create a persona',
} as const;

// A card's power (lib/personaPower.ts) and the New persona card; named here too for the callers that read them here.
export { setEnabled, NewPersonaCard };

/**
 * What the new persona flow's Confirm writes through: the daemon's existing `POST /api/personas`, the existing
 * companion choice (`PUT` species, the one booted at startup, read again into its store), then the list.
 */
export function wizardDeps(currentCompanion: string | null, refresh: () => Promise<void>): ConfirmDeps {
  return {
    create: createPersona,
    chooseCompanion: async (id) => { await chooseSpecies(id); await useSpecies.getState().load(); },
    currentCompanion,
    refresh,
  };
}

/**
 * Personas (concept 02, the kit's Personas mock): every persona as the kit's PersonaCard, with its power, its spool-up
 * (Ready once the voice has spoken), its mic, Edit, Open chat and Delete, the Default badge on the default persona and
 * Make default on the others, and one New persona card closing the list.
 * Composition only: each card is fed by adapters/personas.ts; the banner and the bell are AppPage's.
 */
export function Personas() {
  const order = usePersonas((s) => s.order);
  const byId = usePersonas((s) => s.byId);
  const loading = usePersonas((s) => s.loading);
  const error = usePersonas((s) => s.error);
  const refresh = usePersonas((s) => s.refresh);
  const update = usePersonas((s) => s.update);
  const remove = usePersonas((s) => s.remove);

  const [toggleError, setToggleError] = useState<string | null>(null);
  const [togglePending, setTogglePending] = useState<{ id: string; on: boolean } | null>(null);
  const toggling = useRef(false);
  const [drafting, setDrafting] = useState(false);
  const cooldowns = useSettings((s) => s.snapshot?.settings.defaultCooldowns);
  // What a card on "Use Settings brain" names; until it is read, and if it cannot be, such a card names no CLI.
  const settingsBrain = useSettingsBrain((s) => s.state);
  const readSettingsBrain = useSettingsBrain((s) => s.read);
  const forgetSettingsBrain = useSettingsBrain((s) => s.forget);
  const companion = useSpecies((s) => s.snapshot?.chosen);
  const daemon = useConnection((s) => s.daemon);
  // The spool-up: read again whenever a persona turns On or Off, polled until every CLI has checked in and the voice spoke.
  // The default persona, read again whenever the list changes (a delete can move it to the fallback).
  const defaultPersona = useDefaultPersona(order.join(','), refresh);
  const load = useBrainLoadState(`${order.filter((id) => byId[id]?.enabled).join(',')}|${togglePending?.id ?? ''}`);
  const { streamingNow } = useStreamerFacts();

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Read on every visit: the Settings brain is changed on another page, never while this one is open.
  useEffect(() => {
    void readSettingsBrain();
    return forgetSettingsBrain;
  }, [readSettingsBrain, forgetSettingsBrain]);

  const openNew = (): void => {
    // The blank persona takes the default cooldowns from Settings: read them if this session has not yet.
    if (!useSettings.getState().snapshot) void useSettings.getState().load();
    setDrafting(true);
  };

  const power = (id: string, on: boolean): void => {
    if (toggling.current) return;
    toggling.current = true;
    setTogglePending({ id, on });
    setToggleError(null);
    void setEnabled(id, on, { update, refresh })
      .catch((err: unknown) => setToggleError(err instanceof Error ? err.message : `The persona did not ${on ? 'start' : 'stop'}.`))
      .finally(() => { toggling.current = false; setTogglePending(null); });
  };

  const issues: SystemIssue[] = [];
  if (error) issues.push({ id: 'personas-list', severity: 'action', title: 'The personas could not be read', detail: error });
  if (toggleError) issues.push({ id: 'persona-power', severity: 'action', title: 'The persona did not turn on or off', detail: toggleError });
  if (defaultPersona.error) issues.push({ id: 'default-persona', severity: 'attention', title: 'The default persona could not be read or changed', detail: defaultPersona.error });
  if (settingsBrain.status === 'unavailable') {
    issues.push({
      id: 'settings-brain',
      severity: 'attention',
      title: 'The Settings brain could not be read',
      detail: 'A persona that uses it shows no CLI name.',
      fix: { label: 'Try again', icon: 'refresh', run: () => void readSettingsBrain() },
    });
  }

  const pendingName = togglePending && (byId[togglePending.id]?.displayName || byId[togglePending.id]?.name || togglePending.id);
  return (
    <AppPage
      title="Personas"
      // With none, only the empty card's words show (rider R1): the count and the On advice wait for a first persona.
      {...(order.length > 0 ? { subtitle: `${order.length} configured. Each session starts Off: turn one persona On to start its CLI now; run its Agent self-check if replies are paused.` } : {})}
      status={pendingName && <StatusPill tone="loading" label={`Turning ${pendingName} ${togglePending!.on ? 'on' : 'off'}…`} />}
      issues={issues}
    >
      <MicInstallNotice />
      {drafting ? (
        cooldowns ? (
          <NewPersonaWizard
            cooldowns={cooldowns}
            deps={wizardDeps(companion ?? null, refresh)}
            onCancel={() => setDrafting(false)}
            onDone={() => setDrafting(false)}
          />
        ) : (
          <EmptyState icon="settings" title="Reading the default settings…" />
        )
      ) : loading && order.length === 0 ? (
        <EmptyState icon="users" title="Reading your personas…" />
      ) : daemon !== 'connected' && order.length === 0 ? (
        // Whether a persona exists is not known while the daemon is away, so the screen never says there is none.
        <EmptyState icon="monitor" title="Waiting for Nakama" body="Your personas show here once the app reaches its daemon." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-gutter">
          {order.map((id) => {
            const persona = byId[id];
            if (!persona) return null;
            return (
              <PersonaTile
                key={id}
                persona={persona}
                settingsBrain={settingsBrain}
                load={load}
                streamingNow={streamingNow}
                companion={companion ?? id}
                turningOn={togglePending?.id === id && togglePending.on}
                held={togglePending !== null}
                isDefault={defaultPersona.id === id}
                defaultHeld={defaultPersona.pending}
                {...(defaultPersona.id !== undefined ? { onMakeDefault: (pid: string) => void defaultPersona.make(pid) } : {})}
                onPower={power}
                onDelete={(pid) => {
                  if (confirm(`Delete persona "${personaShownName(persona)}"? This cannot be undone.`)) void remove(pid);
                }}
              />
            );
          })}
          {/* With none, the empty state is the one way in; once there is one, the New persona card closes the list. */}
          {order.length === 0 ? (
            <EmptyState icon="users" title={NO_PERSONAS.title} body={NO_PERSONAS.body}
              action={<Btn variant="primary" size="sm" onClick={openNew}>{NO_PERSONAS.action}</Btn>} />
          ) : <NewPersonaCard onOpen={openNew} />}
        </div>
      )}
    </AppPage>
  );
}
