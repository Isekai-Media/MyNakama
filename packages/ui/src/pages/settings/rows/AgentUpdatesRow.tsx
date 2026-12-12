import { Segmented } from '@nakama/kit';
import { AGENT_UPDATES, AGENT_UPDATES_DEFAULT, readAgentUpdates, type AgentUpdates } from '@nakama/contracts/plugin';
import { useSettings } from '../../../store/settings.ts';
import { Row } from './Row.tsx';

const LABELS: Record<AgentUpdates, string> = {
  'start, middle and end': 'Start, middle and end',
  'end only': 'End only',
};

/** General → Voice: how a connected agent speaks. Absent reads as three beats. */
export function AgentUpdatesRow() {
  const stored = useSettings((s) => s.snapshot?.settings.conversation?.agentUpdates);
  const save = useSettings((s) => s.save);
  const value = readAgentUpdates(stored);
  return (
    <Row title="Agent updates" sentence="Three short spoken lines as a connected agent works, or only the final answer.">
      <Segmented
        label="Agent updates"
        hideLabel
        choices={AGENT_UPDATES.map((id) => ({ id, label: LABELS[id] }))}
        value={value}
        isDefault={value === AGENT_UPDATES_DEFAULT}
        onPick={(id) => void save({ conversation: { agentUpdates: id } })}
      />
    </Row>
  );
}
