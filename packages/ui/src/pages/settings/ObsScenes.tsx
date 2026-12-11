import { useEffect, useState } from 'react';
import { Card, Select, StatusPill } from '@nakama/kit';
import { OBS_SCENE_BEHAVIOURS, saveObsSceneEnergies, saveObsScenes, unknownObsScene, watchObsScenes, type ObsSceneSnapshot } from '../../api/obsScenes.ts';
import { ENERGY_CHOICES } from '../../lib/companionMotion.ts';
import type { SceneBehaviourId } from '@nakama/contracts/obs';

/** The energy choice that sets nothing: the scene leaves the companion's energy as it is. */
const NO_ENERGY = '';

/** Why Nakama is not connected, in words that say what to do about it. */
function notConnected(problem: ObsSceneSnapshot['problem']): string {
  return problem === 'password-needed' ? 'OBS needs a password. Update it in the OBS connection settings. Using your current preferences.'
    : problem === 'password-wrong' ? 'OBS rejected the password. Update it in the OBS connection settings. Using your current preferences.'
    : problem === 'not-obs' ? 'The OBS connection did not answer as OBS. Check its port in the OBS connection settings. Retrying automatically; using your current preferences.'
    : 'OBS unavailable — using your current preferences. Reconnecting automatically.';
}

/** A scene's energy choices: no change, the companion's energies, and a saved name the list does not hold, kept
 *  visible so saving another scene never silently replaces it. */
function energyChoices(energy: string): Array<{ id: string; label: string }> {
  const known = ENERGY_CHOICES.map((c) => ({ id: c.id as string, label: c.label }));
  const kept = energy !== NO_ENERGY && !known.some((c) => c.id === energy) ? [{ id: energy, label: energy }] : [];
  return [{ id: NO_ENERGY, label: 'No change' }, ...known, ...kept];
}

/**
 * What Nakama sees in OBS, and what each scene does to the companion. It only reads OBS: the two choices per scene
 * are saved in Nakama's own settings, and nothing on this page changes a scene, a source or an output.
 */
export function ObsScenes() {
  const [state, setState] = useState<ObsSceneSnapshot>(unknownObsScene);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => watchObsScenes(setState), []);
  const connected = state.state === 'connected';
  // The ordered feed owns the state shown: a save only reports its failure, so a late answer never revives old state.
  const save = (write: Promise<unknown>, failed: string) => {
    setSaving(true); setError('');
    void write.catch(() => setError(failed)).finally(() => setSaving(false));
  };
  return (
    <section aria-label="OBS scene behaviours">
      <Card
        icon="video"
        title="Companion behaviour by OBS scene"
        subtitle="Choose a resting cycle, calm movement or camera gaze using your companion’s existing animations, and the energy a scene sets when you switch to it."
        aside={<StatusPill tone={connected ? 'ok' : 'warning'} label={connected ? 'Connected to OBS.' : 'Not connected to OBS.'} />}
      >
        <div role="status" className="flex flex-col gap-1">
          {connected
            ? <>
              <p className="text-body text-ink">Scene: {state.scene ?? 'Unknown'}</p>
              <p className="text-caption text-ink-muted">Stream: {state.live ? 'live' : 'not live'} · Recording: {state.recording ? 'on' : 'off'}</p>
            </>
            : <p className="text-body text-ink">{notConnected(state.problem)}</p>}
        </div>
        {state.scenes.map((scene) => {
          const energy = Object.hasOwn(state.energies, scene) ? state.energies[scene]! : NO_ENERGY;
          return (
            <div key={scene} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-body text-ink break-all">{scene}</span>
              <span className="flex flex-wrap items-center gap-2">
                <Select
                  label={`Behaviour for ${scene}`}
                  hideLabel
                  disabled={saving || !connected}
                  value={Object.hasOwn(state.mapping, scene) ? state.mapping[scene]! : 'default'}
                  choices={OBS_SCENE_BEHAVIOURS}
                  onChange={(id) => save(saveObsScenes({ ...state.mapping, [scene]: id as SceneBehaviourId }), 'Could not save the behaviour. Please try again.')}
                />
                <Select
                  label={`Energy for ${scene}`}
                  hideLabel
                  disabled={saving || !connected}
                  value={energy}
                  choices={energyChoices(energy)}
                  onChange={(id) => {
                    // The whole column is sent: this scene's entry is set, or taken out for "No change".
                    const { [scene]: _, ...others } = state.energies;
                    save(saveObsSceneEnergies(id === NO_ENERGY ? others : { ...others, [scene]: id }), 'Could not save the energy. Please try again.');
                  }}
                />
              </span>
            </div>
          );
        })}
        {error && <p role="alert" className="text-caption text-action">{error}</p>}
      </Card>
    </section>
  );
}
