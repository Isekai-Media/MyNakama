import { CompanionCliPanel } from '../../../components/CompanionCliPanel.tsx';
import { AgentRoles } from './AgentRoles.tsx';

/** Settings → More → Brain: the AI it thinks with, then what each role spends. */
export function BrainPanel() {
  return (
    <div className="flex flex-col gap-4">
      <CompanionCliPanel />
      <AgentRoles />
    </div>
  );
}
