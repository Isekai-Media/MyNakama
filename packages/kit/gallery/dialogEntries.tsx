// The gallery pages of the modal and the kit's shared "are you sure", placed in the Messaging group.
import { useState } from 'react';
import { Btn, ConfirmDialog, Dialog } from '../src/index.ts';
import { State, type Entry } from './registry.tsx';

const GOES = ['games/zelda', 'games/zelda/bosses', 'games/zelda/dungeons', 'games/zelda/items'];

function ConfirmDemo({ start = false, many = false, noYes = false }: { start?: boolean; many?: boolean; noYes?: boolean }) {
  const [open, setOpen] = useState(start);
  const [said, setSaid] = useState('Nothing answered yet.');
  return (
    <span className="flex flex-col gap-1">
      <Btn variant="danger" onClick={() => setOpen(true)}>Delete the sample</Btn>
      <span className="text-caption text-ink-muted">{said}</span>
      <ConfirmDialog
        open={open}
        title="Delete this sample?"
        question={`Delete "games/zelda" and the ${many ? 16 : GOES.length} things in it?`}
        list={{ label: 'What goes', items: GOES, more: many ? 'and 12 more' : null }}
        onConfirm={noYes ? undefined : () => { setOpen(false); setSaid('Yes.'); }}
        onCancel={() => { setOpen(false); setSaid('Cancelled.'); }}
      >
        <p className="text-caption text-ink-muted">{noYes ? 'Your Yes is in; this waits for the other half.' : 'It cannot be undone.'}</p>
      </ConfirmDialog>
    </span>
  );
}

function DialogDemo() {
  const [open, setOpen] = useState(false);
  return (
    <span>
      <Btn variant="secondary" onClick={() => setOpen(true)}>Open the dialog</Btn>
      <Dialog open={open} title="It cannot be done now" icon="info" onCancel={() => setOpen(false)} actions={<Btn variant="secondary" onClick={() => setOpen(false)}>OK</Btn>}>
        <p className="text-body text-ink">Turn the sample on first. Nothing was changed.</p>
      </Dialog>
    </span>
  );
}

export const DIALOG_ENTRIES: Entry[] = [
  {
    id: 'confirm-dialog', group: 'Messaging', title: 'Confirm dialog', kit: ['ConfirmDialog'],
    render: () => (
      <>
        <State name="press to open (Cancel has the focus; Escape cancels)"><ConfirmDemo /></State>
        <State name="a long list"><ConfirmDemo many /></State>
        <State name="no Yes left to give"><ConfirmDemo noYes /></State>
      </>
    ),
  },
  {
    id: 'dialog', group: 'Messaging', title: 'Dialog', kit: ['Dialog'],
    render: () => <State name="press to open (one answer)"><DialogDemo /></State>,
  },
];
