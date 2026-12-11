import { arriveOnboarding, completeOnboarding, logFirstRun, meetCompanion } from '../../api/onboarding.ts';
import { saveDefaultPersona, saveUserName } from '../../api/userName.ts';
import { switchProfile, getProfile } from '../../api/profile.ts';
import { saveCompanionCli } from '../../api/cli.ts';
import { chooseSpecies } from '../../api/species.ts';
import { useVoiceInstallStore } from '../../voice/install/store.ts';
import { useProfile } from '../../store/profile.ts';
import { useSpecies } from '../../store/species.ts';
import { usePersonas } from '../../store/personas.ts';
import { setEnabled } from '../../lib/personaPower.ts';
import type { FirstRunDeps } from './actions.ts';

/** The first run's answers wired to the daemon and the page's stores (the one place the screens' actions meet them). */
export function liveDeps(): FirstRunDeps {
  return {
    log: logFirstRun,
    saveUserName,
    switchProfile: async (profile) => {
      const snapshot = await switchProfile(profile);
      useProfile.getState().setProfile(snapshot.profile ?? profile);
      return snapshot;
    },
    saveCompanionCli,
    startVoiceInstall: () => useVoiceInstallStore.getState().start(),
    chooseSpecies: async (id) => {
      await chooseSpecies(id);
      await useSpecies.getState().load();
    },
    saveDefaultPersona,
    completeOnboarding: async () => {
      const state = await completeOnboarding([]);
      // Finishing settles the profile (a streamer's answer becomes "set up, not streaming"): the page reads it again.
      await getProfile().then((s) => useProfile.getState().setProfile(s.profile ?? null), () => undefined);
      return state;
    },
    arriveOnboarding,
    meetCompanion,
    turnPersonaOn: (id) => setEnabled(id, true, { update: usePersonas.getState().update, refresh: usePersonas.getState().refresh }),
  };
}
