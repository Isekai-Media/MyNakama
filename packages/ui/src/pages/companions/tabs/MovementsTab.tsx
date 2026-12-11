import { useEffect, useState } from 'react';
import { getIdleThoughts, postAvatarCommand, setIdleThoughts, type AlertVoiceOverride } from '../../../api/avatar.ts';
import type { SpeciesDetail } from '../../../api/species.ts';
import type { PersonaConfig } from '../../../api/types.ts';
import { usePersonas } from '../../../store/personas.ts';
import { useSettings } from '../../../store/settings.ts';
import { useProfile } from '../../../store/profile.ts';
import { STUDIO_COPY, moveFilterView, movementGroups, movementLabel, type MoveFilterView, type MoveLevel } from '../../../lib/companionStudio.ts';
import { ANY_ENERGY, liveLevel, shownEnergy, shownRange, type CompanionRange } from '../../../lib/companionMotion.ts';
import type { CompanionPreferences } from '../../../lib/companionPrefs.ts';
import type { EnergyMoves } from '../../../lib/energyMoves.ts';
import type { BaseRows } from '../../../lib/baseRows.ts';
import { companionManifestRel } from '../../../lib/species.ts';
import { Btn, Collapsible, Icon, Toggle } from '@nakama/kit';
import { MovementSection } from '../MovementSection.tsx';
import { TestPanel } from '../TestPanel.tsx';
import type { PreviewBridge } from '../usePreviewBridge.ts';
import { useEnergyMoves } from '../useEnergyMoves.ts';

export interface MovementsTabProps {
  detail: SpeciesDetail | null;
  noCompanions: boolean;
  bridge: PreviewBridge;
  /** The streamer profile: the Stream events section shows. */
  streamer: boolean;
  persona: PersonaConfig | undefined;
  voice: AlertVoiceOverride | undefined;
  testing: { speak: boolean; onSpeak: (on: boolean) => void };
}

export interface MovementsLayoutProps extends MovementsTabProps {
  /** The energy stop: All, or the energy in force. */
  level: MoveLevel;
  range: CompanionRange;
  /** What the energy in force draws on (`useEnergyMoves`): undefined while read, null when it cannot be. */
  moves: EnergyMoves | null | undefined;
  /** The base rows the companion's kept clips stand for (`lib/baseRows.ts`); absent: none. */
  rows?: BaseRows;
  onAll: (on: boolean) => void;
}

/**
 * The Movements tab (energy and range on top as filters, 2026-11-19). The energy row's
 * stops filter the moves list: a level is the energy itself, and the list shows the moves it draws on; All, this
 * session's view only, shows every move. The filter's rule is the body's own (`lib/energyMoves.ts`).
 */
export function MovementsTab(p: MovementsTabProps) {
  const [showAll, setShowAll] = useState(false);
  const prefs = useSettings((s) => s.snapshot?.settings.companion as Partial<CompanionPreferences> | undefined);
  const profile = useProfile((s) => s.profile);
  const live = useSettings((s) => s.snapshot?.live?.energy ?? null);
  // The filter follows the energy the companion is in, the stop its energy row checks (energy display syncs).
  const energy = shownEnergy(prefs?.energy ?? null, profile, liveLevel(live)).id;
  const liveRange = useSettings((s) => s.snapshot?.live?.range ?? null);
  const range = shownRange(prefs?.range ?? null, liveRange).id;
  const { moves, rows } = useEnergyMoves(companionManifestRel(p.detail), energy, range);
  // Under "any" (B3) the body picks its own level, so every move it has can play: the list shows them all.
  return <MovementsLayout {...p} level={showAll || live === ANY_ENERGY ? 'all' : energy} range={range} moves={moves} rows={rows} onAll={setShowAll} />;
}

/** The tab top to bottom: the quick switches (the fourth wall first), the movement settings, the
 *  Stream events section (streamer only: the test buttons; the event reactions live in the persona editor's Stream tab),
 *  the moves. */
export function MovementsLayout(p: MovementsLayoutProps) {
  return (
    <div className="flex flex-col gap-4">
      <QuickToggles persona={p.persona} />
      <MovementSection all={{ on: p.level === 'all', onChange: p.onAll }} />
      {p.streamer && <TestPanel bridge={p.bridge} voice={p.voice} speak={p.testing.speak} onSpeak={p.testing.onSpeak} />}
      {p.detail ? (
        <MoveList detail={p.detail} canPlay={p.bridge.can.play} onPlay={p.bridge.play} view={moveFilterView(p.level, p.range, p.moves)} {...(p.rows ? { rows: p.rows } : {})} />
      ) : (
        <p className="text-caption text-ink-muted">{p.noCompanions ? STUDIO_COPY.noCompanions : 'Reading the companion…'}</p>
      )}
    </div>
  );
}

/** The chosen companion's own movements (its package's promoted clips), one collapsible section per kind (posture
 *  changes included), each titled with its count; `view` keeps the ones the energy stop shows and says which. A press
 *  plays one on the preview's stage only, when the preview's engine can. A kept clip with a base row reads as that row
 *  beside its own name (the dragon's spin: "Spin · Tail chase"); the press still plays its own name. */
export function MoveList({ detail, canPlay, onPlay, view, rows }: { detail: SpeciesDetail; canPlay: boolean; onPlay: (clip: string) => void; view: MoveFilterView; rows?: BaseRows }) {
  if (detail.movements.length === 0) return <p className="text-caption text-ink-muted">{STUDIO_COPY.noMovements}</p>;
  const groups = movementGroups(detail.movements, view.keep);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-caption text-ink-muted">{groups.length === 0 ? STUDIO_COPY.noMovesForEnergy : view.line}</p>
      {!canPlay && <p className="text-caption text-ink-muted">{STUDIO_COPY.playSoon}</p>}
      {groups.map((g) => (
        <Collapsible key={g.kind} id={`movements.clips.${g.kind}`} title={<>{g.title} {g.items.length}</>} aside={g.sentence}>
          <div className="flex flex-wrap gap-1">
            {g.items.map((m) => {
              const row = rows?.get(m.name);
              return (
                <Btn
                  key={m.name}
                  variant="secondary"
                  disabled={!canPlay}
                  onClick={() => onPlay(m.name)}
                  title={row ? `${m.name} (the base row ${row})` : m.name}
                  {...(m.name === detail.defaultClip ? { icon: <Icon name="home" /> } : {})}
                >
                  {movementLabel(m.name, row)}
                </Btn>
              );
            })}
          </div>
        </Collapsible>
      ))}
      {detail.defaultClip && (
        <p className="text-caption text-ink-muted">{STUDIO_COPY.restsIn} ({movementLabel(detail.defaultClip)}).</p>
      )}
    </div>
  );
}

/** The persona's fourth-wall setting: on unless it was saved off. */
export function fourthWallEnabled(persona: PersonaConfig | undefined): boolean {
  return persona?.avatar?.fourthWall?.enabled ?? true;
}

/**
 * The quick on/off switches, the very top of the tab and never folded: "Face the viewer, break the
 * fourth wall" first, then idle thoughts (moved here from the old Voice tab: what it does while idle is behaviour).
 */
export function QuickToggles({ persona }: { persona: PersonaConfig | undefined }) {
  return (
    <section aria-label={STUDIO_COPY.quickToggles} className="flex flex-wrap items-start gap-x-6 gap-y-3">
      <FourthWallSection persona={persona} />
      <IdleThoughtsSection />
    </section>
  );
}

/**
 * The fourth-wall switch (moved here from the persona editor, where it sat among the voice settings). How
 * the companion faces the viewer is a movement. No hooks: the caller saves. The renderer applies it to a humanoid
 * model's head and gaze only; a species companion does not read it, and the line under the switch says so.
 */
export function FourthWallControl({ persona, onChange }: { persona: PersonaConfig | undefined; onChange: (on: boolean) => void }) {
  return (
    <div className="flex max-w-xs flex-col gap-1">
      <div className="flex items-center gap-3">
        <span className="text-caption text-ink">{STUDIO_COPY.fourthWall}</span>
        <Toggle checked={fourthWallEnabled(persona)} disabled={!persona} label={STUDIO_COPY.fourthWall} onChange={onChange} />
      </div>
      <p className="text-caption text-ink-muted">
        Turns a humanoid model’s head and gaze toward the viewer on alerts and while it speaks. Off: it keeps its own
        heading. A species companion does not use this setting yet.
      </p>
    </div>
  );
}

/** The idle-thoughts switch, drawn from the daemon's state. No hooks: the caller reads and saves. */
export function IdleThoughtsControl({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex max-w-xs flex-col gap-1">
      <div className="flex items-center gap-3">
        <span className="text-caption text-ink">{STUDIO_COPY.idleThoughts}</span>
        <Toggle checked={on} label={STUDIO_COPY.idleThoughts} onChange={onChange} />
      </div>
      <p className="text-caption text-ink-muted">{STUDIO_COPY.idleThoughtsSentence}</p>
    </div>
  );
}

/** Idle thoughts, read from and saved to the daemon (`/api/avatar/idle-thoughts`, install-wide) exactly as the old Voice
 *  tab did: a failed save puts the switch back. */
export function IdleThoughtsSection() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    getIdleThoughts().then((v) => { if (alive) setOn(v); }, () => undefined);
    return () => { alive = false; };
  }, []);
  return (
    <IdleThoughtsControl
      on={on}
      onChange={(next) => {
        setOn(next);
        void setIdleThoughts(next).catch(() => setOn(!next));
      }}
    />
  );
}

/** The switch, saving avatar.fourthWall.enabled on the persona and telling every renderer at once. */
export function FourthWallSection({ persona }: { persona: PersonaConfig | undefined }) {
  const update = usePersonas((s) => s.update);
  return (
    <FourthWallControl
      persona={persona}
      onChange={(on) => {
        if (!persona) return;
        void update(persona.id, { avatar: { ...persona.avatar, fourthWall: { enabled: on } } });
        void postAvatarCommand({ cmd: 'fourthWall', on }).catch(() => undefined);
      }}
    />
  );
}
