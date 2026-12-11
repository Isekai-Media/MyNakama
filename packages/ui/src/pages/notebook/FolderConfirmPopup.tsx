import { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '@nakama/kit';
import { cancelFolderChange, confirmFolderChange, getPending, type PendingFolderOp } from '../../api/secondBrain.ts';
import { pollWhileVisible } from '../memory/poll.ts';
import { POPUP_TITLE, popupFiles, popupQuestion, popupState, shownOp } from './folderPopup.ts';

/**
 * CONFIRMATION 2 (round 2, ruling 4): every folder rename or delete that waits shows here, wherever the user is in the
 * app, naming the folder, the action and the files that go, with Yes and Cancel. Yes is a POST to the confirm route
 * with the operation's id; Cancel drops it. The change runs only when the streamer has ALSO said yes out loud (the
 * Brain's row): the pop-up says so, and stays up until both are in, the change is cancelled, or it runs out.
 * It reads what waits on a timer while the window is visible, never from the socket. The look, the focus and Escape
 * (Cancel) are the kit's ConfirmDialog; this file holds only what is asked and what the answers do.
 */
export function FolderConfirmPopup({ read = getPending }: { read?: typeof getPending } = {}) {
  const [ops, setOps] = useState<PendingFolderOp[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tick = useCallback(async () => { setOps((await read()).pending); }, [read]);
  useEffect(() => {
    void tick().catch(() => undefined);
    return pollWhileVisible(document, () => tick());
  }, [tick]);

  const op = shownOp(ops);
  if (!op) return null;
  const run = (job: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    job().then(() => tick(), (err: Error) => { setError(`Not done: ${err.message.replace(/_/g, ' ')}.`); return tick(); })
      .catch(() => undefined).finally(() => setBusy(false));
  };
  return <FolderConfirm op={op} busy={busy} error={error} onYes={() => run(() => confirmFolderChange(op.id))} onCancel={() => run(() => cancelFolderChange(op.id))} />;
}

/** The pop-up as the kit's confirm: the question, the files that go, what is still needed, and Yes (until it is given) and Cancel. */
export function FolderConfirm({ op, busy, error, onYes, onCancel }: {
  op: PendingFolderOp; busy: boolean; error: string | null; onYes: () => void; onCancel: () => void;
}) {
  const { shown, more } = popupFiles(op);
  return (
    <ConfirmDialog
      title={POPUP_TITLE[op.action]}
      question={popupQuestion(op)}
      icon={op.action === 'delete' ? 'trash' : 'edit'}
      list={{ label: 'The files that go', items: shown, more }}
      onConfirm={op.popup ? undefined : onYes}
      onCancel={onCancel}
      busy={busy}
    >
      <p className="text-caption text-ink-muted">{popupState(op)}</p>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
    </ConfirmDialog>
  );
}
