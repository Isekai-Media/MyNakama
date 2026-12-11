import { Btn, EmptyState, Icon } from '@nakama/kit';

/** The last card in the list: start a new persona, step by step (the new persona flow, `wizard/`). */
export function NewPersonaCard({ onOpen }: { onOpen: () => void }) {
  return (
    <EmptyState
      icon="userPlus"
      title="New persona"
      body="Step by step: its name, brain, voice, companion and memory."
      action={<Btn variant="secondary" icon={<Icon name="plus" />} onClick={onOpen}>Create</Btn>}
    />
  );
}
