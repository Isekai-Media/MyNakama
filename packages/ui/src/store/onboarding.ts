import { create } from 'zustand';
import { arriveOnboarding, getOnboarding, type ArrivalCard, type OnboardingState } from '../api/onboarding.ts';

/** loading = asking the daemon; active = the first run (or a re-run) fills the window; arrive = the Arrive card
 *  (a desktop first run just finished, design § 11); off = the app. */
type OnboardingPhase = 'loading' | 'active' | 'arrive' | 'off';

interface OnboardingStore {
  phase: OnboardingPhase;
  /** Set once a first run has finished; the logo motion is skippable from then on. */
  completedAt: string | null;
  /** The card the daemon owes now (its words), or null. */
  arrival: ArrivalCard | null;
  load: (signal?: AbortSignal) => Promise<void>;
  /** Settings → First run → Run it again. */
  rerun: () => void;
  /** The first run completed: the daemon's answer says whether the Arrive card follows. */
  finish: (state: Pick<OnboardingState, 'completedAt' | 'arrival'>) => void;
  /** The card is dismissed: recorded by the daemon, then the app. A failed record still lets the user go (the card
   *  comes back at the next launch, which is the honest outcome). */
  arrived: () => Promise<void>;
}

const phaseOf = (state: Pick<OnboardingState, 'needed' | 'arrival'>): OnboardingPhase =>
  state.needed ? 'active' : state.arrival ? 'arrive' : 'off';

export const useOnboarding = create<OnboardingStore>((set) => ({
  phase: 'loading',
  completedAt: null,
  arrival: null,
  load: async (signal) => {
    try {
      const state = await getOnboarding(signal);
      set({ phase: phaseOf(state), completedAt: state.completedAt, arrival: state.arrival ?? null });
    } catch {
      // An unreachable daemon never traps the user in the first run.
      if (!signal?.aborted) set({ phase: 'off' });
    }
  },
  rerun: () => set({ phase: 'active' }),
  finish: (state) =>
    set((s) => ({
      phase: state.arrival ? 'arrive' : 'off',
      completedAt: state.completedAt ?? s.completedAt,
      arrival: state.arrival ?? null,
    })),
  arrived: async () => {
    set({ phase: 'off', arrival: null });
    try {
      await arriveOnboarding();
    } catch {
      /* the card shows again at the next launch */
    }
  },
}));
