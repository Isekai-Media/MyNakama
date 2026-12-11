import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, EmptyState, IconBtn, ListRow, RowGroup, StatusPill, StepProgress, seatSteps } from '@nakama/kit';
import { BRAIN_BOX_GROUPS, brainBoxStatus, briefLine, helperRows, seatState, showsSteps } from '../../adapters/helpers.ts';
import { readBrainBrief, type BrainBrief } from '../../api/brainBrief.ts';
import { companionSpool } from '../../adapters/spool.ts';
import { getClis, type CliInfo } from '../../api/avatar.ts';
import { useRuntime } from '../../store/runtime.ts';
import { useBrainLoadState } from '../brainLoad/useBrainLoad.ts';
import { useStreamerFacts } from '../../shell/useStreamerFacts.ts';
import { helperShown } from './companionDoors.ts';

const POLL_MS = 5000;

/**
 * The brain box: the three CLIs your companion thinks with (the brain topology), the Brain under a Brain heading,
 * then Chat and Data Scientist under a Helpers heading. Each row shows its state only (2026-11-21): Off or Idle,
 * then, once the companion starts (from this page's power or the Personas page, the same start), Starting with its
 * 1 Briefed, 2 Check-in, then Ready, from `GET /api/brain/load`, the read the Persona page shows. All three start with
 * the companion and stop with it; no row starts a CLI of its own. Every row opens its persona's CLI page.
 * Once the Brain is Ready, its row shows the brief flag (`GET /api/brain/brief`): green while its session holds the
 * brief, amber while a change waits for the next turn, with the last "re-briefed: …" line.
 * The Chat helper reads chat from Streamer.bot, so its row shows only while Stream mode is on,
 * and the box's pill counts only the rows it shows.
 */
export function HelpersCard({ connected, className }: { connected: boolean; className: string }) {
  const navigate = useNavigate();
  const [clis, setClis] = useState<CliInfo[] | null>(null);
  const [brief, setBrief] = useState<BrainBrief | null>(null);

  useEffect(() => {
    if (!connected) return undefined;
    let alive = true;
    const load = () => {
      void getClis()
        .then((r) => alive && setClis(r.clis))
        .catch(() => alive && setClis(null));
      // The brief flag: read with the same poll, never a second timer.
      void readBrainBrief().then((b) => alive && setBrief(b));
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [connected]);

  // The companion is on when a persona runs or is starting: the same runtime the Persona page's power reads.
  const persona = useRuntime((s) => Object.entries(s.byId).find(([, r]) => r.state === 'running' || r.state === 'spawning')?.[0] ?? null);
  const on = connected && persona !== null;
  // Read again when the companion turns on or off, then polled while the seats come up (pages/brainLoad/loadView.ts).
  const load = useBrainLoadState(persona ?? '');
  // THE one spool-up state (adapters/spool.ts): the Persona page's card reads the same derivation.
  const { streamingNow } = useStreamerFacts();
  const spool = companionSpool(on, load);
  const seats = spool.seats.filter((seat) => helperShown(seat.id, streamingNow));
  const { voice } = spool;
  const known = connected ? clis : null;
  const rows = helperRows(known ?? []).filter((row) => helperShown(row.id, streamingNow));
  const briefed = briefLine(on, connected ? brief : null);
  return (
    <Card
      icon="layers"
      title="Brain and helpers"
      subtitle={`The ${streamingNow ? 'three' : 'two'} CLIs your companion thinks with. They start with your companion and stop with it.`}
      aside={connected && <StatusPill {...brainBoxStatus(on, seats, voice)} />}
      loading={connected && clis === null}
      className={className}
    >
      {!connected ? (
        <EmptyState icon="monitor" title="Waiting for Nakama" body="The brain and its helpers show here once the app reaches its daemon." />
      ) : (
        BRAIN_BOX_GROUPS.map((group) => (
          <RowGroup key={group.id} title={group.title}>
            {rows.filter((row) => group.roles.includes(row.id)).map((row) => {
              const seat = seats.find((s) => s.id === row.id)!;
              return (
                <ListRow
                  key={row.id}
                  icon={row.icon}
                  title={row.title}
                  detail={row.detail}
                  state={seatState(on, seat, voice, row.state)}
                  below={showsSteps(on, seat, voice)
                    ? <StepProgress steps={seatSteps(seat, voice)} label={`${row.title} spool-up`} />
                    : row.id === 'brain' && briefed
                      ? <span data-brief={briefed.tone} className="inline-flex flex-wrap items-center gap-2"><StatusPill tone={briefed.tone} label={briefed.label} /><span className="text-caption text-ink-muted">{briefed.detail}</span></span>
                      : undefined}
                  action={row.openCli && (
                    <IconBtn icon="terminal" label={`Open the ${row.title} CLI`} variant="secondary" onClick={() => navigate(row.openCli!)} />
                  )}
                />
              );
            })}
          </RowGroup>
        ))
      )}
    </Card>
  );
}
