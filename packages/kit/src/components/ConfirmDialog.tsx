import type { ReactNode } from 'react';
import { Btn } from './Btn.tsx';
import { DIALOG_INITIAL, Dialog } from './Dialog.tsx';
import type { IconName } from './icons.tsx';

/** What goes if the person says yes: a named list, a few lines long, and the line for the rest. */
export interface ConfirmList { label: string; items: readonly string[]; more?: string | null }

/**
 * The "are you sure": a Dialog that asks one question about something that cannot be undone, lists what goes, and
 * answers with a danger Yes or a Cancel. Cancel takes the first focus, so Enter on a dialog that just appeared never
 * says yes. Without `onConfirm` there is no Yes (it is already given, or not the person's to give here) and Cancel
 * stays. `busy` holds both buttons while the answer is on its way. Extra lines (what is still needed, an error) go
 * in as children, under the list.
 */
export function ConfirmDialog({ open = true, title, question, icon = 'trash', list, confirmLabel = 'Yes', cancelLabel = 'Cancel', onConfirm, onCancel, busy = false, children }: {
  open?: boolean;
  title: string;
  question: string;
  icon?: IconName;
  list?: ConfirmList;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm?: () => void;
  onCancel: () => void;
  busy?: boolean;
  children?: ReactNode;
}) {
  const initial = { [DIALOG_INITIAL]: '' };
  return (
    <Dialog
      open={open}
      title={title}
      description={question}
      icon={icon}
      onCancel={() => { if (!busy) onCancel(); }}
      actions={
        <>
          {onConfirm && <Btn variant="danger" disabled={busy} onClick={onConfirm}>{confirmLabel}</Btn>}
          <Btn variant="quiet" disabled={busy} onClick={onCancel} {...initial}>{cancelLabel}</Btn>
        </>
      }
    >
      {list && list.items.length > 0 && (
        <ul aria-label={list.label} className="flex flex-col gap-1">
          {list.items.map((item) => <li key={item} className="text-caption text-ink break-all">{item}</li>)}
          {list.more && <li className="text-caption text-ink-muted">{list.more}</li>}
        </ul>
      )}
      {children}
    </Dialog>
  );
}
