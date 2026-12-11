import { Tabs, tabId, tabPanelId } from '@nakama/kit';
import type { LiveConnections } from './liveConnections.ts';
import { savedVoice } from '../../avatar/speech/VoicePanel.tsx';
import type { SpeciesDetail } from '../../api/species.ts';
import type { PersonaConfig } from '../../api/types.ts';
import { STUDIO_COPY, shownStudioTab, type StudioTabId } from '../../lib/companionStudio.ts';
import type { Pixels } from '../../lib/streamerSetup.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';
import { MovementsTab } from './tabs/MovementsTab.tsx';
import { ModelTab } from './tabs/ModelTab.tsx';
import { EffectsTab } from './tabs/EffectsTab.tsx';
import { ObsTab } from './tabs/ObsTab.tsx';
import { SpellbookTab } from './tabs/SpellbookTab.tsx';

/** What the stream event buttons need from the studio: the speak switch, held above the tabs so a trip to another tab
 *  keeps it. Their voice is not state: it is the persona's saved one, read from the persona on every render. */
interface StudioTesting {
  speak: boolean;
  onSpeak: (on: boolean) => void;
}

export interface StudioTabsProps {
  tabs: ReadonlyArray<{ id: StudioTabId; label: string }>;
  tab: StudioTabId;
  onTab: (id: StudioTabId) => void;
  detail: SpeciesDetail | null;
  noCompanions: boolean;
  persona: PersonaConfig | undefined;
  bridge: PreviewBridge;
  link: string | null;
  stage: Pixels;
  /** The one connection state (liveConnections.ts): the OBS tab's count and list. */
  connections: LiveConnections;
  onClosed: (id: string) => void;
  /** The streamer profile: the stream event buttons and the event reactions show. */
  streamer: boolean;
  testing: StudioTesting;
}

/** The Studio's tab row and its panel, named to each other. */
const STUDIO_TABS_ID = 'studio';

/** The chosen companion's tabs: Movements, Spellbook (its book of commands, read only), Model, Effects, and OBS on the streamer profile (no
 *  Voice tab: the voice is the persona's, and its other controls moved to Model and Movements). They sit inside the
 *  control panel's one scrolling column (the strip stays pinned while it scrolls). Each tab shows only its own settings:
 *  Movements holds the movement settings, the Stream events section
 *  (streamer only) and the companion's moves, under the quick switches (tabs/MovementsTab.tsx). A tab id that is not shown (a
 *  saved `voice`) opens Movements. The row names the one panel
 *  it switches (`aria-controls`), and the panel names its tab. */
export function StudioTabs(p: StudioTabsProps) {
  const { detail, bridge } = p;
  const tab = shownStudioTab(p.tab);
  // The persona's saved voice, derived here so a voice saved in the persona editor reaches the event buttons with no
  // visit to another tab (it was once reported up by the old Voice tab's panel, and went stale while that was unmounted).
  const voice = savedVoice(p.persona?.avatar?.voice);
  return (
    <>
      <div className="sticky top-0 z-10 shrink-0">
        <Tabs label="Companion" items={p.tabs} active={tab} onPick={p.onTab} fill idPrefix={STUDIO_TABS_ID} />
      </div>
      <div role="tabpanel" id={tabPanelId(STUDIO_TABS_ID)} aria-labelledby={tabId(STUDIO_TABS_ID, tab)} className="px-4 py-3">
        {tab === 'obs' ? (
          <ObsTab link={p.link} stage={p.stage} connections={p.connections} onClosed={p.onClosed} />
        ) : tab === 'movements' ? (
          <MovementsTab detail={detail} noCompanions={p.noCompanions} bridge={bridge} streamer={p.streamer} persona={p.persona} voice={voice} testing={p.testing} />
        ) : tab === 'spellbook' ? (
          // Keyed by the companion, so a switch opens the new one's book on its index.
          <SpellbookTab key={detail?.id ?? ''} companion={detail ? detail.id : p.noCompanions ? null : undefined} />
        ) : !detail ? (
          <Reading noCompanions={p.noCompanions} />
        ) : tab === 'model' ? (
          <ModelTab detail={detail} />
        ) : (
          <EffectsTab detail={detail} />
        )}
      </div>
    </>
  );
}

function Reading({ noCompanions }: { noCompanions: boolean }) {
  return <p className="text-caption text-ink-muted">{noCompanions ? STUDIO_COPY.noCompanions : 'Reading the companion…'}</p>;
}

/** The tabs collapsed to a strip while the preview fills the page: the kit's tabs in a column, on the surface with its
 *  edge, the tab the page returns to marked. Picking one opens that tab and the page again. */
export function CollapsedTabs({ tabs, active, onOpen }: { tabs: StudioTabsProps['tabs']; active: StudioTabId; onOpen: (id: StudioTabId) => void }) {
  return <Tabs label="Companion" items={tabs} active={active} onPick={onOpen} vertical />;
}
