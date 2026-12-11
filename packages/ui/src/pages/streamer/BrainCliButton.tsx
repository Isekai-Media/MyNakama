import { useNavigate } from 'react-router-dom';
import { Btn, Icon } from '@nakama/kit';
import { brainCliPath } from '../../components/BrainQuestionNotice.tsx';
import { useBrainQuestions } from '../../store/brainQuestions.ts';
import { usePersonas } from '../../store/personas.ts';

export const BRAIN_CLI_LABEL = 'Brain CLI';
export const BRAIN_CLI_ASKING_LABEL = 'The Brain is asking';
const BRAIN_CLI_HINT = 'Opens the Brain\'s CLI window: view only, except for a question it asks at start.';

/**
 * The Streamer section's way to the Brain's CLI window (the question buttons, 2026-12-01). It is highlighted, in
 * the question's own words, while a Brain asks a question at start, and it goes to the persona that is asking;
 * otherwise to the first persona that is on. It never answers: the user does, in the CLI window.
 */
export function BrainCliButton() {
  const navigate = useNavigate();
  const asking = Object.values(useBrainQuestions((s) => s.byPersona))[0];
  const onId = usePersonas((s) => s.order.find((id) => s.byId[id]?.enabled));
  const personaId = asking?.personaId ?? onId;
  if (!personaId) return null;
  return (
    <Btn variant={asking ? 'primary' : 'secondary'} icon={<Icon name="terminal" />}
      title={asking ? `${asking.question.words} Answer it in the CLI.` : BRAIN_CLI_HINT}
      {...(asking ? { 'data-attention': 'question' } : {})}
      onClick={() => navigate(brainCliPath(personaId))}>
      {asking ? BRAIN_CLI_ASKING_LABEL : BRAIN_CLI_LABEL}
    </Btn>
  );
}
