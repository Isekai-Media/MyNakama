import { useState } from 'react';
import { Btn, DangerAction } from '@nakama/kit';
import { useSettings } from '../../../store/settings.ts';
import type { RowProps } from './Row.tsx';

const DONE = 'Done: these settings are back to their defaults, and the memories are kept.';

/**
 * Reset: size, monitor, quiet hours and sleep back to their defaults. Memories, personas and
 * every other setting are kept; there is no wipe here (a destructive "forget everything" is not
 * offered in V1). It is the danger zone's one action on General (the kit's DangerZone).
 */
export function ResetRow(_props: RowProps) {
  const resetCompanion = useSettings((s) => s.resetCompanion);
  const [done, setDone] = useState(false);
  return (
    <DangerAction
      label="Reset"
      help="Restore these settings; this keeps your memories."
      status={done ? <p role="status" className="text-caption text-ok">{DONE}</p> : undefined}
      action={(
        <Btn
          variant="danger"
          onClick={async () => {
            await resetCompanion();
            setDone(true);
          }}
        >
          Reset preferences
        </Btn>
      )}
    />
  );
}
