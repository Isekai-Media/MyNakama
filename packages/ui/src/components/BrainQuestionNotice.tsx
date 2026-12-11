import { useNavigate } from 'react-router-dom';
import { Btn, Card, Icon } from '@nakama/kit';
import { useBrainQuestionPoll, useBrainQuestions } from '../store/brainQuestions.ts';

export const ANSWER_IN_CLI = 'Answer it in the CLI';
/** The persona's CLI page: while its Brain asks, it opens on the Brain's tab with the question and its three buttons. */
export const brainCliPath = (personaId: string): string => `/personas/${encodeURIComponent(personaId)}/cli`;

/**
 * The notification a Brain's start-up question raises, on every screen (2026-12-01): the question in its own
 * words, and the way to the CLI window where the user answers it. It never answers; only the user does, in the CLI.
 * It also holds the app's one read of the Brains' questions (`useBrainQuestionPoll`).
 */
export function BrainQuestionNotice() {
  useBrainQuestionPoll();
  const navigate = useNavigate();
  const asking = Object.values(useBrainQuestions((s) => s.byPersona));
  if (!asking.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md">
      {asking.map(({ personaId, question }) => (
        <div key={personaId} role="alert" data-brain-question={question.kind}>
          <Card tone="attention" collapsible={false} title={question.words}
            actions={<Btn variant="primary" icon={<Icon name="terminal" />} onClick={() => navigate(brainCliPath(personaId))}>{ANSWER_IN_CLI}</Btn>}>
            <span className="text-caption text-ink-muted">The Brain waits for your answer. Nakama never answers it for you.</span>
          </Card>
        </div>
      ))}
    </div>
  );
}
