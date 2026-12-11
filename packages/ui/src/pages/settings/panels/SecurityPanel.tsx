/**
 * Settings → Safety (the security layer, B1): per channel, who may talk to the companion, a length limit (lower only)
 * and a hold-for-review switch, with the defaults in sight and Reset to defaults. Every change saves the whole config;
 * the daemon re-reads it through its fail-closed reader and the panel shows what came back.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  answerHeld, getSecurityLog, loadSecurityConfig, putSecurityConfig,
  type Address, type ChannelPolicy, type LayerChannel, type LayerLogEntry, type SecurityLogView, type SecurityView,
} from '../../../api/security.ts';
import { Btn, Card, StatusPill, TextField } from '@nakama/kit';
import { Switch } from '../rows/Row.tsx';
import {
  ADDRESS_LABEL, CHANNEL_COPY, DISCARD_LABEL, HOLD_LABEL, HOLD_SENTENCE, IGNORED_EMPTY, IGNORED_FAILED, IGNORED_SENTENCE, IGNORED_TITLE,
  LIMIT_LABEL, NOT_ACTIVE, READ_AGAIN, RELEASE_LABEL, RESET_LABEL, SECURITY_FAILED, SECURITY_SCREEN_WORDS, SECURITY_SENTENCE, WHO_LABEL,
  addressChoices, clampLimit, defaultLine, entryStatus, isAtDefaults, limitHint, newestFirst, reasonLine, timeLabel, withPolicy,
} from './securityView.ts';


interface CardProps {
  channel: LayerChannel;
  policy: ChannelPolicy;
  fallback: ChannelPolicy;
  options: readonly Address[];
  cap: number;
  busy: boolean;
  onChange: (patch: Partial<ChannelPolicy>) => void;
}

/** One channel (no hooks): the address choices the daemon allows, the limit, the review switch, the defaults. */
export function SecurityChannelCard({ channel, policy, fallback, options, cap, busy, onChange }: CardProps) {
  const copy = CHANNEL_COPY[channel];
  const choices = addressChoices(options);
  // The field always shows the number the layer will keep (a typed 9999 reads back as the cap).
  const commitLimit = (typed: string, box: { value: string }) => {
    const next = clampLimit(typed, cap, policy.maxChars);
    box.value = String(next);
    if (next !== policy.maxChars) onChange({ maxChars: next });
  };
  return (
    <section aria-label={copy.label}>
      <Card title={copy.label} subtitle={copy.sentence}>
        <div className="flex flex-col gap-2">
          <span className="text-body text-ink">{WHO_LABEL}</span>
          {choices.length === 1 ? (
            <span className="text-body text-ink-muted">{ADDRESS_LABEL[choices[0]!.address]}</span>
          ) : (
            <div role="radiogroup" aria-label={WHO_LABEL} className="flex flex-wrap gap-2">
              {choices.map((c) => (
                <Btn
                  key={c.address}
                  role="radio"
                  aria-checked={policy.address === c.address}
                  data-address={c.address}
                  disabled={busy}
                  variant={policy.address === c.address ? 'primary' : 'secondary'}
                  onClick={() => onChange({ address: c.address })}
                >
                  {c.label}
                </Btn>
              ))}
            </div>
          )}
        </div>
        <span className="max-w-xs">
          <TextField
            key={`${channel}-${policy.maxChars}`}
            label={LIMIT_LABEL}
            type="number"
            min={1}
            max={cap}
            step={1}
            defaultValue={String(policy.maxChars)}
            disabled={busy}
            hint={limitHint(cap, fallback.maxChars)}
            onCommit={commitLimit}
          />
        </span>
        <div className="flex items-start justify-between gap-4">
          <span className="flex flex-col min-w-0">
            <span className="text-body text-ink">{HOLD_LABEL}</span>
            <span className="text-caption text-ink-muted">{HOLD_SENTENCE}</span>
          </span>
          <Switch on={policy.holdForReview} label={`${HOLD_LABEL}: ${copy.label}`} onChange={(on) => onChange({ holdForReview: on })} />
        </div>
        <p className="text-caption text-ink-muted">{defaultLine(fallback)}</p>
      </Card>
    </section>
  );
}

interface ViewProps {
  view: SecurityView;
  failed: boolean;
  busy: boolean;
  onChange: (channel: LayerChannel, patch: Partial<ChannelPolicy>) => void;
  onReset: () => void;
}

/** The whole section (no hooks): the sentence, one card per channel, Reset to defaults. */
export function SecurityPanelView({ view, failed, busy, onChange, onReset }: ViewProps) {
  return (
    <div className="flex flex-col gap-4">
      {!view.active && <p className="text-body text-attention">{NOT_ACTIVE}</p>}
      <p className="text-body text-ink-muted">{SECURITY_SENTENCE}</p>
      {failed && <p role="alert" className="text-caption text-action">{SECURITY_FAILED}</p>}
      {view.channels.map((channel) => (
        <SecurityChannelCard
          key={channel}
          channel={channel}
          policy={view.config[channel]}
          fallback={view.defaults[channel]}
          options={view.options[channel]}
          cap={view.caps[channel]}
          busy={busy}
          onChange={(patch) => onChange(channel, patch)}
        />
      ))}
      <span><Btn variant="secondary" disabled={busy || isAtDefaults(view.config, view.defaults, view.channels)} onClick={onReset}>{RESET_LABEL}</Btn></span>
    </div>
  );
}

/** A daemon without the security routes (no composition yet): the honest line first, the channels named, and no live
 *  control, since there is nothing to save to. No value is shown: the defaults and caps come only from the daemon. */
export function SecurityNoRouteView() {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-body text-attention">{NOT_ACTIVE}</p>
      <p className="text-body text-ink-muted">{SECURITY_SENTENCE}</p>
      {(Object.keys(CHANNEL_COPY) as LayerChannel[]).map((channel) => (
        <section key={channel} aria-label={CHANNEL_COPY[channel].label} aria-disabled="true">
          <Card title={CHANNEL_COPY[channel].label} subtitle={CHANNEL_COPY[channel].sentence} aside={<StatusPill tone="idle" label="Off" />} />
        </section>
      ))}
      <p className="text-caption text-ink-muted">{SECURITY_SCREEN_WORDS.inactive_no_route}</p>
      <span><Btn variant="secondary" disabled>{RESET_LABEL}</Btn></span>
    </div>
  );
}

interface ListProps {
  log: SecurityLogView;
  busy: boolean;
  failed?: boolean;
  onRelease: (id: string) => void;
  onDiscard: (id: string) => void;
  onRefresh: () => void;
}

/** One line the layer set aside (no hooks): the time, the channel, the reason in plain words, the sanitized text, and
 *  for a line still waiting, Release and Discard. */
function IgnoredRow({ entry, waiting, busy, onRelease, onDiscard }: { entry: LayerLogEntry; waiting: boolean; busy: boolean; onRelease: (id: string) => void; onDiscard: (id: string) => void }) {
  return (
    <li data-entry={entry.id} className="flex flex-col gap-1">
      <span className="text-caption text-ink-muted flex flex-wrap gap-x-2">
        <span className="tabular-nums">{timeLabel(entry.at)}</span>
        <span>{CHANNEL_COPY[entry.channel].label}</span>
        <span>{reasonLine(entry)}</span>
        <span className={waiting ? 'text-attention' : 'text-ink-muted'}>{entryStatus(entry)}</span>
      </span>
      <span className="text-body text-ink break-words">{entry.text}</span>
      {waiting && (
        <span className="flex gap-2">
          <Btn variant="secondary" data-act="release" data-id={entry.id} disabled={busy} onClick={() => onRelease(entry.id)}>{RELEASE_LABEL}</Btn>
          <Btn variant="secondary" data-act="discard" data-id={entry.id} disabled={busy} onClick={() => onDiscard(entry.id)}>{DISCARD_LABEL}</Btn>
        </span>
      )}
    </li>
  );
}

/** What the companion ignored (no hooks): every line the layer set aside, newest first; a held line waits for you. */
export function IgnoredList({ log, busy, failed = false, onRelease, onDiscard, onRefresh }: ListProps) {
  const waiting = new Set(log.held.map((h) => h.id));
  const rows = newestFirst(log.entries);
  return (
    <section aria-label={IGNORED_TITLE}>
      <Card title={IGNORED_TITLE} subtitle={IGNORED_SENTENCE} actions={<Btn variant="secondary" disabled={busy} onClick={onRefresh}>{READ_AGAIN}</Btn>}>
      {failed && <p role="alert" className="text-caption text-action">{IGNORED_FAILED}</p>}
      {rows.length === 0 ? (
        <p className="text-caption text-ink-muted">{IGNORED_EMPTY}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((entry) => (
            <IgnoredRow key={entry.id} entry={entry} waiting={waiting.has(entry.id)} busy={busy} onRelease={onRelease} onDiscard={onDiscard} />
          ))}
        </ul>
      )}
      </Card>
    </section>
  );
}

/** Settings → Safety: reads the config on open; each change and Reset saves the whole config. */
export function SecurityPanel() {
  const [view, setView] = useState<SecurityView | null>(null);
  const [noRoute, setNoRoute] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<SecurityLogView>({ active: false, entries: [], held: [] });
  const [logFailed, setLogFailed] = useState(false);

  const readLog = useCallback((signal?: AbortSignal) => {
    getSecurityLog(signal)
      .then((l) => { setLog(l); setLogFailed(false); })
      .catch(() => { if (!signal?.aborted) setLogFailed(true); });
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    loadSecurityConfig(ctrl.signal)
      .then((load) => {
        if (load.kind === 'inactive_no_route') setNoRoute(true);
        else setView(load.view);
        setFailed(false);
      })
      .catch(() => { if (!ctrl.signal.aborted) setFailed(true); });
    readLog(ctrl.signal);
    return () => ctrl.abort();
  }, [readLog]);

  const save = useCallback((config: SecurityView['config']) => {
    setBusy(true);
    putSecurityConfig(config)
      .then((v) => { setView(v); setFailed(false); })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  }, []);

  // A line already answered elsewhere comes back as a refusal; the list is read again either way.
  const answer = useCallback((id: string, act: 'release' | 'discard') => {
    setBusy(true);
    answerHeld(id, act)
      .catch(() => setLogFailed(true))
      .finally(() => { setBusy(false); readLog(); });
  }, [readLog]);

  if (noRoute) return <SecurityNoRouteView />;
  if (!view) return failed ? <p role="alert" className="text-caption text-action">{SECURITY_SCREEN_WORDS.error}</p> : null;
  return (
    <div className="flex flex-col gap-4">
      <SecurityPanelView
        view={view}
        failed={failed}
        busy={busy}
        onChange={(channel, patch) => save(withPolicy(view.config, channel, patch))}
        onReset={() => save(view.defaults)}
      />
      {view.active && (
        <IgnoredList
          log={log}
          busy={busy}
          failed={logFailed}
          onRelease={(id) => answer(id, 'release')}
          onDiscard={(id) => answer(id, 'discard')}
          onRefresh={() => readLog()}
        />
      )}
    </div>
  );
}
