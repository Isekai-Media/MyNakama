import type { ReactNode } from 'react';
import { Btn } from './Btn.tsx';
import { CompanionArt } from './CompanionArt.tsx';
import { Icon, type IconName } from './icons.tsx';
import { PowerControl, type RuntimeState } from './PowerControl.tsx';
import { StatusPill } from './StatusPill.tsx';
import { StepProgress, personaFlow, type SpoolSeat, type VoiceSpool } from './StepProgress.tsx';
import { Toggle } from './Toggle.tsx';
import type { Tone } from './tone.ts';

/** The persona fields the card shows, named as in Nakama's `PersonaConfig` (a later adapter passes them through). */
export interface PersonaFacts {
  id: string;
  displayName: string;
  cli: { command: string };
  cooldowns: { perPersonaSeconds: number };
  filters: { respondToMentions: readonly string[] };
}

export type DetailTone = 'error' | 'warning' | 'muted';
const DETAIL_TONE: Record<DetailTone, string> = { error: 'text-action', warning: 'text-attention', muted: 'text-ink-muted' };

const STATE: Record<RuntimeState, { tone: Tone; label: string }> = {
  stopped: { tone: 'idle', label: 'Off' },
  spawning: { tone: 'loading', label: 'Starting' },
  running: { tone: 'ok', label: 'On' },
  error: { tone: 'error', label: 'Error' },
};

/**
 * One persona: its companion's portrait (a slot), its name and id, the facts that matter at a glance, its start-up as
 * one flow (Booting, Loading, Ready when the voice is heard; never a row per CLI), the mic (one state, the same as the CLI window's), Edit,
 * Open CLI, Delete when the screen can delete, and the one power control. Its one line (`detail`) is a failure in the
 * action tone and read out as an alert, or a status line (a warm-up, a seat holding things up) in a quieter tone.
 */
export function PersonaCard({
  persona, companion, state, seats, voice, micOn, onPower, onMic, onEdit, onOpenCli, onDelete, detail, detailTone = 'error', pid,
  micDisabled = false, micHint, powerDisabled = false, openCliAttention, openCliLabel = 'Open CLI', marker,
}: {
  persona: PersonaFacts;
  companion: string;
  state: RuntimeState;
  /** The CLIs coming up behind the persona (Brain, Chat, Data Scientist); the card folds them into one flow. */
  seats: readonly SpoolSeat[];
  voice: VoiceSpool;
  micOn: boolean;
  onPower?: (state: RuntimeState) => void;
  onMic?: (on: boolean) => void;
  onEdit?: (id: string) => void;
  onOpenCli?: (id: string) => void;
  /** Absent: the card has no Delete. The screen asks the person to confirm before it deletes. */
  onDelete?: (id: string) => void;
  /** The card's one line under its facts. */
  detail?: string;
  /** `error` (the default) is a failure, read out as an alert; `warning` and `muted` are status lines. */
  detailTone?: DetailTone;
  /** The process id while it runs, named beside the persona id. */
  pid?: number;
  /** The mic cannot be used now (the persona is not the one running); `micHint` says why. */
  micDisabled?: boolean;
  micHint?: string;
  /** Another turn-on or turn-off is on its way: the power takes no press until it settles. */
  powerDisabled?: boolean;
  /** A question in the CLI waits on the person (its own words): Open CLI is highlighted and says so. */
  openCliAttention?: string;
  /** The words on the button that opens the persona's CLI page (the app says "Open chat"). */
  openCliLabel?: string;
  /** A slot under the name (and the pid while running), for the screen's own mark on this persona (the Personas screen's Default badge or its Make default). */
  marker?: ReactNode;
}) {
  const s = STATE[state];
  const mentions = persona.filters.respondToMentions;
  const facts: ReadonlyArray<{ icon: IconName; label: string; value: string; title?: string }> = [
    { icon: 'terminal', label: 'CLI', value: persona.cli.command },
    { icon: 'clock', label: 'Cooldown', value: `${persona.cooldowns.perPersonaSeconds}s` },
    { icon: 'zap', label: 'Triggers', value: `${mentions.length} mention${mentions.length === 1 ? '' : 's'}`, title: mentions.join(', ') },
  ];
  return (
    <article data-kit="persona-card" data-persona={persona.id} data-state={state} className="flex flex-col gap-card-gap p-card rounded-card border border-line bg-surface shadow-raised min-w-0">
      <header className="flex gap-4">
        <CompanionArt companion={companion} size="md" />
        <div className="flex flex-col gap-2 min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <span className="flex flex-col min-w-0 flex-1">
              <h3 className="text-section text-ink truncate">{persona.displayName}</h3>
              {pid ? <span className="text-caption text-ink-muted font-mono truncate">{`pid ${pid}`}</span> : null}
              {marker && <span className="flex pt-1">{marker}</span>}
            </span>
            <StatusPill tone={s.tone} label={s.label} />
          </div>
          <dl className="flex flex-col divide-y divide-line">
            {facts.map((f) => (
              <div key={f.label} className="flex items-center gap-2 py-1">
                <dt className="flex items-center gap-1.5 text-caption text-ink-muted flex-1"><Icon name={f.icon} size="sm" />{f.label}</dt>
                <dd className="text-caption text-ink truncate" title={f.title}>{f.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </header>
      {detail && <p role={detailTone === 'error' ? 'alert' : 'status'} className={`text-caption ${DETAIL_TONE[detailTone]}`}>{detail}</p>}
      <StepProgress steps={personaFlow(seats, voice)} label={`${persona.displayName} start-up`} />
      <footer className="flex flex-wrap items-center gap-2">
        <Toggle checked={micOn} onChange={onMic} label={`Mic for ${persona.displayName}`} icon={micOn ? 'mic' : 'micOff'} disabled={micDisabled} {...(micHint ? { hint: micHint } : {})} />
        <span className="flex-1" />
        <Btn variant="quiet" icon={<Icon name="edit" />} onClick={() => onEdit?.(persona.id)}>Edit</Btn>
        <Btn variant={openCliAttention ? 'primary' : 'secondary'} icon={<Icon name="terminal" />} onClick={() => onOpenCli?.(persona.id)}
          {...(openCliAttention ? { 'data-attention': 'question', title: `${openCliAttention} Answer it in the CLI.` } : {})}>{openCliLabel}</Btn>
        {onDelete && <Btn variant="ghost" icon={<Icon name="trash" />} aria-label={`Delete ${persona.displayName}`} onClick={() => onDelete(persona.id)}>Delete</Btn>}
        <PowerControl state={state} onPress={onPower} subject={persona.displayName} disabled={powerDisabled} />
      </footer>
    </article>
  );
}
