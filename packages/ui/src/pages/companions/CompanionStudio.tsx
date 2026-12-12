import { useEffect, useState } from 'react';
import { Btn } from '@nakama/kit';
import { Icon } from '@nakama/kit';
import { useProfile } from '../../store/profile.ts';
import { useSpecies } from '../../store/species.ts';
import { useModule } from '../../shell/useModule.ts';
import { drawnOnDesktop } from './drawnOnDesktop.ts';
import { PREVIEW_OFF_AIR } from './stagePreview.ts';
import { useStagePreview } from './useStagePreview.ts';
import { STUDIO_COPY, studioTabs, type LightingChoice, type StudioTabId } from '../../lib/companionStudio.ts';
import { desktopStage } from '../../lib/streamerSetup.ts';
import { CompanionPicker } from './CompanionPicker.tsx';
import { StudioStrip } from './StudioStrip.tsx';
import { ObsPreview } from './ObsPreview.tsx';
import { usePreviewBridge } from './usePreviewBridge.ts';
import { useStudioControl } from './useStudioControl.ts';
import { LiveInObsBanner } from './LiveInObsBanner.tsx';
import { useCompanionStudio } from './useCompanionStudio.ts';
import { useStudioLayout } from './useStudioLayout.ts';
import { popOutPreview } from './popOut.ts';
import { StudioTabs, CollapsedTabs } from './StudioTabs.tsx';
import { ShowcaseControl } from './ShowcaseControl.tsx';
import { EngineReadout } from './EngineReadout.tsx';
import { SPEAK_TEST_LINES_DEFAULT } from './alerts.ts';
import { LoadingOverlay } from './LoadingOverlay.tsx';
import { loadPipeline, type RetryTarget } from './loadPipeline.ts';
import { useLoadTiming } from './useLoadTiming.ts';
import { useRetryTally, useStageBudget } from './useStageBudget.ts';
import { useFacecamFrame } from './useFacecamFrame.ts';
import { useStagedCompanion, useStudioLock } from './useStudioLock.ts';
import { freshPreview, loadVerdict, wayBackShown, wayBackTo, wayOut } from './companionSwitch.ts';
import { useLoadRecord } from './useLoadRecord.ts';
import { currentCompanionId } from '@nakama/contracts/companionIds';
import { canvasOf } from './facecamFrame.ts';
import { FacecamFrame } from './FacecamFrame.tsx';
import { NoMoveZones } from './NoMoveZones.tsx';
import { noMoveMarks } from './noMoveZones.ts';
import { NO_MOVE_ZONES } from '@nakama/contracts/places';
import { useObsEnvironment } from './useObsEnvironment.ts';
import { isObsWorld } from './obsEnvironment.ts';

const MS_PER_SECOND = 1000;

const STAGE_BACKGROUND = 'radial-gradient(120% 120% at 50% 120%, color-mix(in srgb, var(--c-accent) 14%, var(--c-bg)), var(--c-bg))';
/** A stacked page gives the preview this share of the viewport height (the tabs scroll below it). */
const STACKED_PREVIEW_HEIGHT = 'min(60vh, 640px)';

/**
 * The Companion Studio (2026-10-16): pick a companion from the installed companions, then see its
 * movements, model and effects (its voice is the persona's, set in the persona editor); on top the world, the lighting and the stage size, over the OBS preview,
 * which is the overlay itself at the stage's pixels. Responsive: a drag split between the preview and the tabs
 * (remembered), the tabs under the preview on a narrow window, Expand to fill the page, Pop out to its own window.
 * Companion things only: the CLI self-check lives on Overview and in Settings › Brain. The header holds the Showcase
 * with its readout (the preview only).
 *
 * The right panel is the streamer's control panel (2026-10-29), one column read top to bottom: choose the
 * companion, then its tabs, each showing only its own settings in collapsible sections.
 * Movements holds the stream event buttons (TestPanel.tsx: the test alerts, silent by default, Roll and
 * Flip), the clips and the movement settings. Under the canvas only the engine's readout line, the live view of what
 * the engine is doing.
 *
 * Opening it loads in stages behind a loading overlay (2026-10-29): the app, the model, the animations, the
 * stage, each ticked on its real event (loadPipeline.ts). The studio is inert under it and unlocks when every stage
 * is done; a later preview reload of the same companion never locks it again. A stage that never reports fails by name
 * instead of spinning (useStageBudget.ts), and an empty companion list names the package missing its model (NAK-LOAD-001).
 *
 * A switch of companion is a new staged load (port S8, Part A; companionSwitch.ts, useStudioLock.ts): the dropdown
 * chooses through the species store, the overlay comes back, the preview loads again and the studio unlocks when that
 * load is done. Every companion loads the same way (port S10, Part A). A load that fails keeps the studio
 * inert, so the overlay is handed the picker: another companion can always be chosen (companionSwitch.ts `wayOut`). It is
 * handed the one-click way back too, to the last companion that loaded or the dragon, shown through any Retry that
 * follows a failure (useLoadRecord.ts, the daemon's companion-load.json).
 *
 * One dragon source (2026-11-03): while an OBS source is connected, the preview rests under a "Live in OBS" banner
 * and every control drives the OBS dragon through the daemon (useStudioControl.ts); the world select also swaps the OBS
 * dragon's world live. The loading pipeline still reads the preview's own bridge.
 *
 * Live connections (2026-11-14): the header's count, the OBS tab's count and the OBS tab's list read one state
 * (liveConnections.ts, built once in useCompanionStudio), so they always show the same number.
 *
 * Persistent (Nakama talks A, 2026-11-03): StudioHost mounts it once and keeps it for the session; `hidden` says
 * another section shows, and the preview rests until the studio is shown again (useStudioControl's one rest rule).
 */
export function CompanionStudio({ hidden = false }: { hidden?: boolean } = {}) {
  const snapshot = useProfile((s) => s.snapshot);
  // The OBS tab and the Streamer surfaces: the OBS overlay belongs (set up, live or not).
  const streamer = useModule('obs-overlay');
  // The preview, its load stages and the load verdict: the OBS overlay RUNS (live). Off air its page never reports;
  // going live or off air with the Studio open reads the module's state again (useStagePreview.ts).
  const previewing = useStagePreview(snapshot);
  // Desktop mode: the companion is drawn on the desktop. The preview's stage is then the primary screen.
  // The saved stream size stays in s.stage, so streamer mode and the OBS steps keep the size the streamer chose.
  const desktop = drawnOnDesktop(snapshot);
  const s = useCompanionStudio(previewing);
  const stage = desktop ? desktopStage(s.screen) : s.stage;
  // Bumped by the overlay's Retry on a preview stage: the page in the frame loads again. A switch of companion loads it again too.
  const [previewRetries, setPreviewRetries] = useState(0);
  // Every Retry, of either target: a new load attempt, so the silence budget restarts. Only ever counts up.
  const [retries, setRetries] = useState(0);
  const staged = useStagedCompanion(s.chosen, hidden);
  const previewAttempt = previewRetries + staged.reloads;
  const bridge = usePreviewBridge(s.preview, previewAttempt);
  // A stage silent past its budget fails by name (stageBudget.ts); no companion installed fails the model at once.
  const loadAttempt = retries + staged.reloads;
  const pipeline = useStageBudget(loadPipeline({ streamer: previewing, app: s.app, preview: freshPreview(bridge, previewAttempt), companions: s.companions }), loadAttempt);
  // What the overlay says about Retries: this companion's tries of the stage that failed, apart from the attempt above.
  const tries = useRetryTally(s.chosen, pipeline.failed, loadAttempt);
  const { unlocked, overlayGone, onFaded } = useStudioLock(pipeline.done, staged, s.chosen);
  // Which companion last loaded and which last failed: each load's end is told to the daemon, and a
  // companion that fails is offered the one-click way back, through any Retry that follows.
  const loads = useLoadRecord(s.chosen, loadVerdict({ previewing, unlocked, done: pipeline.done, failed: pipeline.failed }), loadAttempt);
  const wayBackTarget = wayBackShown({
    unlocked,
    failed: pipeline.failed !== null,
    triedBefore: (tries.tally?.reasons.length ?? 0) > 0,
    failedLastRun: !!loads?.failed && !!s.chosen && currentCompanionId(loads.failed) === s.chosen,
  }) ? wayBackTo(loads, s.species, s.chosen) : null;
  const readyMs = useLoadTiming(pipeline.stages, unlocked);
  const studio = useStudioControl(bridge, s.live, { unlocked, hidden });
  const control = studio.control;
  const retry = (target: RetryTarget): void => {
    setRetries((n) => n + 1);
    tries.retried();
    if (target === 'app') s.retryApp();
    else setPreviewRetries((n) => n + 1);
  };
  const layout = useStudioLayout();
  const [tab, setTab] = useState<StudioTabId>('movements');
  const [lighting, setLighting] = useState<LightingChoice>({ id: 'clock', label: '', hour: null });
  // "Speak test lines": this session's only, off each time the studio opens; held here so a tab switch keeps it.
  const [speak, setSpeak] = useState(SPEAK_TEST_LINES_DEFAULT);
  const tabs = studioTabs(snapshot);
  const expanded = layout.expanded && previewing;
  const [popOutFailed, setPopOutFailed] = useState(false);
  const openPreview = async (): Promise<void> => {
    try {
      await popOutPreview(stage);
      setPopOutFailed(false);
    } catch {
      setPopOutFailed(true);
    }
  };

  // A reloaded preview follows the clock again: tell it the chosen hour once it says it can take one.
  const { can, hour } = control;
  useEffect(() => {
    if (can.hour) hour(lighting.hour);
  }, [can.hour, hour, lighting.hour]);
  // The same for this world's shadow: a reloaded preview is told the saved switch once it can take it.
  const { shadow } = control;
  useEffect(() => {
    if (can.shadow) shadow(s.shadow);
  }, [can.shadow, shadow, s.shadow]);
  // The face-cam frame on a world with an adjustable face-cam box.
  // The face cam stays on the saved stream canvas. Desktop mode must not retarget it: a new canvas would be
  // relayed to a live OBS source, and the streamer's frame would be saved at the screen's pixels.
  const frame = useFacecamFrame({ world: s.worldInfo, saved: s.facecamRect, stage: s.stage, save: s.setFacecamRect, bridge: control });
  // The OBS environment: OBS's own scenes and sources, marked by the streamer; while OBS answers, the hand-drawn
  // face-cam frame steps aside (it stays as the fallback when OBS cannot be reached).
  const obsWorld = isObsWorld(s.world);
  const obs = useObsEnvironment(obsWorld && streamer, s.sourceMarks, s.setSourceMark);
  const obsLive = obsWorld && obs.reachable;
  const frameShown = frame.shown && !obsLive && !desktop;
  const frameRect = frame.rect;
  const marks = noMoveMarks(NO_MOVE_ZONES, frameShown ? frameRect : null, canvasOf(stage));
  useEffect(() => {
    if (!tabs.some((t) => t.id === tab)) setTab('movements');
  }, [tabs, tab]);

  // The one picker: at the top of the control panel, and in the loading overlay when a load fails (the panel is inert then).
  const picker = <CompanionPicker species={s.species} chosen={s.chosen} onChoose={(id) => void s.choose(id)} />;
  const controlPanel = (
    <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
      <section aria-label={STUDIO_COPY.pickerTitle} className="shrink-0 px-4 py-3 flex flex-col gap-2">
        <h2 className="text-[10px] font-semibold text-ink-muted uppercase tracking-wider">{STUDIO_COPY.pickerTitle}</h2>
        {picker}
        {s.speciesError && <p className="text-xs text-action">{s.speciesError}</p>}
      </section>
      <StudioTabs
        tabs={tabs}
        tab={tab}
        onTab={setTab}
        detail={s.detail}
        noCompanions={s.species.length === 0}
        persona={s.persona}
        bridge={control}
        link={s.link}
        stage={s.stage}
        connections={s.connections}
        onClosed={s.dropLive}
        streamer={streamer}
        testing={{ speak, onSpeak: setSpeak }}
      />
    </div>
  );

  return (
    <div ref={layout.root} className="relative h-full flex flex-col bg-canvas text-ink overflow-hidden">
      <div inert={!unlocked} className="flex-1 min-h-0 flex flex-col">
      <header className="px-6 py-3 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="text-base font-semibold tracking-tight whitespace-nowrap">{STUDIO_COPY.title}</h1>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted bg-surface-raised border border-line rounded-full px-2 py-0.5 whitespace-nowrap">
            <span className={`w-1.5 h-1.5 rounded-full ${s.connections.count > 0 ? 'bg-ok' : 'bg-ink-muted'}`} />
            {s.connections.label}
          </span>
          {readyMs !== null && (
            <span className="text-[11px] text-ink-muted whitespace-nowrap" title="From opening the studio to its controls unlocking, this time">
              ready in {(readyMs / MS_PER_SECOND).toFixed(1)} s
            </span>
          )}
        </div>
        {previewing && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 min-w-0">
            <ShowcaseControl bridge={control} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {previewing && (
            <>
              <Btn
                variant={expanded ? 'primary' : 'neutral'}
                icon={<Icon name={expanded ? 'collapse' : 'expand'} />}
                onClick={() => layout.setExpanded(!expanded)}
                title={expanded ? 'Show the companion and its tabs again' : 'Let the preview fill the page'}
              >
                {expanded ? 'Collapse' : 'Expand'}
              </Btn>
              <Btn variant="neutral" icon={<Icon name="popOut" />} onClick={openPreview} title="Open the preview in its own window (a second monitor works too)">
                Pop out
              </Btn>
            </>
          )}
          <Btn variant="neutral" icon={<Icon name="refresh" />} onClick={() => void useSpecies.getState().load()} title="Look for installed companions again">
            Reload
          </Btn>
        </div>
      </header>
      {previewing && popOutFailed && (
        <p role="alert" className="px-6 py-2 text-xs text-action">Couldn't open the preview window. Try Pop out again.</p>
      )}

      {!expanded && streamer && (
        <section className="px-6 py-3 border-b border-line bg-surface flex flex-col gap-3 min-w-0">
          <StudioStrip
            stages={s.stages}
            world={s.world}
            onWorld={(id) => {
              s.setWorld(id);
              if (studio.live) studio.relay({ op: 'world', world: id });
            }}
            lighting={lighting.id}
            canLight={can.hour}
            onLighting={(l) => {
              setLighting(l);
              hour(l.hour);
            }}
            size={s.size}
            screen={s.screen}
            onSize={s.setSize}
            shadow={s.shadow}
            onShadow={(on) => {
              shadow(on);
              void s.setShadow(on).catch(() => shadow(!on));
            }}
            facecam={frame.available && !obsLive ? { shown: frame.shown, onShown: frame.setShown, onReset: frame.reset, custom: frame.custom } : null}
            obs={obsWorld ? { view: obs.view, onScene: obs.onScene, onMark: obs.onMark } : null}
            desktop={desktop}
          />
        </section>
      )}

      <div className={layout.stack && !expanded ? 'flex-1 min-h-0 overflow-y-auto flex flex-col' : 'flex-1 min-h-0 flex overflow-hidden'}>
        <div
          className={layout.stack && !expanded ? 'shrink-0 flex flex-col gap-3 p-4' : 'flex-1 min-w-0 min-h-0 flex flex-col gap-3 p-4'}
          style={{ background: STAGE_BACKGROUND, ...(layout.stack && !expanded ? { height: STACKED_PREVIEW_HEIGHT } : {}) }}
        >
          <div className="flex-1 min-h-0">
            {previewing ? (
              <ObsPreview
                src={s.preview}
                stage={stage}
                bridge={control}
                waiting={STUDIO_COPY.previewWaiting}
                attempt={previewAttempt}
                overlay={studio.live || (frameShown && frameRect) || marks.length ? (scale) => (
                  <>
                    {studio.live && <LiveInObsBanner />}
                    {marks.length > 0 && <NoMoveZones marks={marks} scale={scale} />}
                    {frameShown && frameRect && (
                      <FacecamFrame rect={frameRect} canvas={frame.canvas} scale={scale} onChange={frame.change} onCommit={frame.commit} />
                    )}
                  </>
                ) : undefined}
              />
            ) : (
              <p className="h-full flex items-center justify-center text-xs text-ink-muted">{streamer ? PREVIEW_OFF_AIR : STUDIO_COPY.noPreviewDesktop}</p>
            )}
          </div>
          {previewing && !expanded && <EngineReadout state={control.state} canReport={control.can.state} />}
        </div>

        {expanded ? (
          <CollapsedTabs
            tabs={tabs}
            active={tab}
            onOpen={(id) => {
              setTab(id);
              layout.setExpanded(false);
            }}
          />
        ) : layout.stack ? (
          <aside className="border-t border-line bg-surface flex flex-col min-h-[480px]">{controlPanel}</aside>
        ) : (
          <>
            <div
              {...layout.handle}
              className="shrink-0 w-1.5 cursor-col-resize bg-line/60 hover:bg-accent/60 focus-visible:outline-none focus-visible:bg-accent"
              title="Drag to resize · double-click to reset"
            />
            <aside className="shrink-0 bg-surface flex flex-col min-h-0" style={{ width: layout.tabsWidth }}>
              {controlPanel}
            </aside>
          </>
        )}
      </div>
      </div>
      {!overlayGone && (
        <LoadingOverlay
          pipeline={unlocked ? { ...pipeline, done: true, failed: null, retry: null } : pipeline}
          onRetry={retry}
          tally={tries.tally}
          onFaded={onFaded}
          escape={wayOut({ failed: pipeline.failed, unlocked, installed: s.species.length }) ? picker : undefined}
          wayBack={wayBackTarget ? { name: wayBackTarget.name, lastGood: wayBackTarget.lastGood, onUse: () => void s.choose(wayBackTarget.id) } : undefined}
        />
      )}
    </div>
  );
}
