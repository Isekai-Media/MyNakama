import type { StepGuideHook } from './steps.ts';

/**
 * Where the companion guides a step, later (the companion as guide after V1): its line spoken and shown,
 * its cue played on the stage. Every step already passes its `guide` here, so that work fills this one component and
 * touches no step. Today it renders nothing, whatever the step carries.
 */
export function StepGuide(_props: { guide?: StepGuideHook }) {
  return null;
}
