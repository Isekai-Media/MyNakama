import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Btn, Card, ListRow, Select } from '@nakama/kit';
import { useSettings } from '../../store/settings.ts';
import { listPersonas } from '../../api/personas.ts';
import { getAvatarWorlds, type LibraryWorld } from '../../api/avatar.ts';
import { companionPersona, overlayUrl } from '../../lib/overlayLink.ts';
import { offeredStages, stageChoiceLabel, stageChoices } from '../../lib/streamerSetup.ts';
import { useStreamerSetup } from '../../store/streamerSetup.ts';
import { useObsScene } from '../../store/obsScene.ts';
import { worldInForce } from '@nakama/contracts/obs';
import { FrameCapControl } from '../../components/FrameCapControl.tsx';
import { ShowFpsControl } from '../../components/ShowFpsControl.tsx';

const COPIED_MS = 1500;
const OBS_PREVIEW_ROUTE = '/companions';

/** The Streamer tab's Overlay topic: the overlay link with Copy, the Stage, the frame rate, and the OBS
 *  preview. Moved whole from the Streamer tab; it reads its personas and stages only once its topic is open. */
export function StreamerOverlay() {
  const snapshot = useSettings((s) => s.snapshot);
  const [copied, setCopied] = useState(false);
  const [persona, setPersona] = useState<string | null>(null);
  const [installed, setStages] = useState<LibraryWorld[]>([]);
  // The OBS world is offered only while OBS is connected (the shell's watch feeds this state), as in the Companion Studio.
  const obsConnected = useObsScene((s) => s.snapshot?.state === 'connected');
  const stages = offeredStages(installed, obsConnected);
  const setup = useStreamerSetup((s) => s.view);
  const patchSetup = useStreamerSetup((s) => s.patch);
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    listPersonas(controller.signal).then((p) => setPersona(companionPersona(p)), () => undefined);
    getAvatarWorlds(controller.signal)
      .then(({ worlds }) => setStages(stageChoices(worlds)), () => undefined);
    return () => controller.abort();
  }, []);

  // The stage is the one the setup saved while it is offered, else the first offered (the saved world is never overwritten).
  const world = worldInForce(setup?.overlayWorld ?? null, stages.map((w) => w.id));
  // The link is made for OBS, so it names the SAVED world (the OBS world even while OBS is off); the Select shows the world in force.
  const url = snapshot ? overlayUrl(snapshot.settings, { persona, world: setup?.overlayWorld ?? world }) : null;
  const copy = url && (
    <Btn
      variant="secondary"
      onClick={() => {
        void navigator.clipboard?.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), COPIED_MS);
      }}
    >
      {copied ? 'Copied' : 'Copy link'}
    </Btn>
  );
  return (
    <>
      <Card icon="link" title="Overlay link" aside={copy || undefined} collapsible={false}>
        {url && <span className="text-caption text-ink-muted font-mono break-all">{url}</span>}
        {stages.length > 0 && (
          <Select
            label="Stage"
            value={world}
            choices={stages.map((w) => ({ id: w.id, label: stageChoiceLabel(w) }))}
            onChange={(id) => void patchSetup({ overlayWorld: id || null }).catch(() => undefined)}
          />
        )}
        <FrameCapControl />
        <ShowFpsControl />
      </Card>
      <ListRow icon="video" title="OBS preview" detail="See exactly how your companion is framed in a 16:9 stream." wrap onOpen={() => navigate(OBS_PREVIEW_ROUTE)} />
    </>
  );
}
