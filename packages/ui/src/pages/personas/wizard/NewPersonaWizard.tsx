import { useMemo, useReducer, useState } from 'react';
import { Btn, Card, StepProgress } from '@nakama/kit';
import type { PersonaConfig, PersonaCooldowns } from '../../../api/types.ts';
import { confirmDraft, PersonalityNotSavedError, startDraft, type ConfirmDeps, type WizardDraft } from './draft.ts';
import { StepGuide } from './StepGuide.tsx';
import { stepSummaries, type WizardStepId } from './steps.ts';
import { canAdvance, canConfirm, currentStep, progressSteps, startState, wizardReducer } from './wizardState.ts';

const asIs = (draft: WizardDraft): WizardDraft => draft;

/**
 * "New persona" (2026-11-24): the step flow General → Agent → Voice → Preferred companion → Memory → Confirm.
 * The shell knows no step by name: it renders the registry's current one (`steps.ts`), with its guide hook, under the
 * kit's StepProgress. ONE draft lives here in memory; the only save is Confirm's, through `confirmDraft`.
 * The first run hosts this same flow (the same questions in the same order). It may leave a step out
 * (`skip`: Voice, until a voice is installed), start the draft from its own answers (`prepare`: its companion), and
 * name its own title and Cancel. Both are read once, when the walk starts.
 */
export function NewPersonaWizard({ cooldowns, deps, onDone, onCancel, skip, prepare = asIs, title = 'New persona', cancelLabel = 'Cancel' }: {
  cooldowns: PersonaCooldowns;
  deps: ConfirmDeps;
  onDone: (created: PersonaConfig) => void;
  onCancel: () => void;
  skip?: readonly WizardStepId[];
  prepare?: (draft: WizardDraft) => WizardDraft;
  title?: string;
  cancelLabel?: string;
}) {
  const skipKey = (skip ?? []).join(',');
  const initial = useMemo(
    () => startState(prepare(startDraft(cooldowns)), skipKey ? (skipKey.split(',') as WizardStepId[]) : []),
    // `prepare` is read once: a host that passes a new function each render never restarts the walk.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cooldowns, skipKey],
  );
  const [state, dispatch] = useReducer(wizardReducer, initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Made, but its personality did not save: Confirm becomes Continue, so it is never created twice. */
  const [made, setMade] = useState<PersonaConfig | null>(null);
  const step = currentStep(state);
  const Fields = step.Fields;

  async function confirm(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      onDone(await confirmDraft(state.draft, deps));
    } catch (err) {
      if (err instanceof PersonalityNotSavedError) setMade(err.created);
      setError(err instanceof Error ? err.message : 'The persona could not be created.');
    } finally {
      setSaving(false);
    }
  }

  const actions = (
    <>
      <Btn variant="quiet" size="sm" onClick={() => dispatch({ type: 'back' })} disabled={state.index === 0 || saving || made !== null}>Back</Btn>
      <span className="flex-1" />
      {made ? (
        <Btn variant="primary" size="sm" onClick={() => onDone(made)}>Continue</Btn>
      ) : step.commits ? (
        <Btn variant="primary" size="sm" onClick={() => void confirm()} disabled={!canConfirm(state) || saving} loading={saving}>
          {saving ? 'Creating…' : 'Confirm and create'}
        </Btn>
      ) : (
        <Btn variant="primary" size="sm" onClick={() => dispatch({ type: 'next' })} disabled={!canAdvance(state)}>
          {state.returnToConfirm ? 'Back to Confirm' : 'Next'}
        </Btn>
      )}
    </>
  );

  return (
    <Card
      collapsible={false}
      icon="plus"
      title={title}
      subtitle={`${step.title}: ${step.sentence}`}
      aside={<Btn variant="quiet" size="sm" onClick={onCancel} disabled={saving}>{cancelLabel}</Btn>}
      actions={actions}
    >
      <StepProgress steps={progressSteps(state)} label="New persona steps" />
      <StepGuide guide={step.guide} />
      <Fields
        draft={state.draft}
        setDraft={(draft) => dispatch({ type: 'edit', draft })}
        goTo={(id) => dispatch({ type: 'goTo', id })}
        summaries={stepSummaries(state.draft).filter((s) => state.steps.some((w) => w.id === s.id))}
      />
      {error && <p role="alert" className="text-caption text-action break-all">{error}</p>}
    </Card>
  );
}
