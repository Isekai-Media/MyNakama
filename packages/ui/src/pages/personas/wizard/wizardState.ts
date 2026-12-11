/**
 * Where the new persona flow is: which step, the one draft, and whether an edit link from Confirm sent the user back
 * (then Next returns straight to Confirm). Pure: the shell holds it in a reducer.
 */
import type { Step } from '@nakama/kit';
import type { WizardDraft } from './draft.ts';
import { WIZARD_STEPS, type WizardStep, type WizardStepId } from './steps.ts';

export interface WizardState {
  /** The steps this flow walks: the registry's, less any a host left out (the first run leaves Voice out until a voice
   *  is installed). The order is always the registry's. */
  steps: readonly WizardStep[];
  index: number;
  draft: WizardDraft;
  /** Set by Confirm's edit links: the next Next goes back to Confirm. */
  returnToConfirm: boolean;
}

type WizardAction =
  | { type: 'edit'; draft: WizardDraft }
  | { type: 'next' }
  | { type: 'back' }
  | { type: 'goTo'; id: WizardStepId };

const confirmIndex = (state: WizardState): number => state.steps.findIndex((s) => s.commits);

/** A fresh walk. `skip` names steps to leave out (never Confirm, which saves). */
export function startState(draft: WizardDraft, skip: readonly WizardStepId[] = []): WizardState {
  const steps = (WIZARD_STEPS as readonly WizardStep[]).filter((s) => s.commits || !skip.includes(s.id as WizardStepId));
  return { steps, index: 0, draft, returnToConfirm: false };
}

export function currentStep(state: WizardState): WizardStep {
  return state.steps[state.index]!;
}

/** Next is offered on every step but the last, and only while the step is valid. */
export function canAdvance(state: WizardState): boolean {
  return state.index < state.steps.length - 1 && currentStep(state).isValid(state.draft);
}

/** Every step before this one must hold for Confirm to save (a step left invalid by an edit blocks it). */
export function canConfirm(state: WizardState): boolean {
  return currentStep(state).commits === true && state.steps.every((s) => s.isValid(state.draft));
}

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'edit':
      return { ...state, draft: action.draft };
    case 'next':
      if (!canAdvance(state)) return state;
      return { ...state, index: state.returnToConfirm ? confirmIndex(state) : state.index + 1, returnToConfirm: false };
    case 'back':
      return state.index > 0 ? { ...state, index: state.index - 1, returnToConfirm: false } : state;
    case 'goTo': {
      const to = state.steps.findIndex((s) => s.id === action.id);
      // Only back to a step already passed; Confirm's links set the return.
      if (to < 0 || to >= state.index) return state;
      return { ...state, index: to, returnToConfirm: state.index === confirmIndex(state) };
    }
  }
}

/** The kit's StepProgress steps: done behind, active here, pending ahead. */
export function progressSteps(state: WizardState): Step[] {
  return state.steps.map((s, i) => ({ id: s.id, label: s.title, state: i < state.index ? 'done' : i === state.index ? 'active' : 'pending' }));
}
