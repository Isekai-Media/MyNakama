import { useState } from 'react';
import { IconBtn } from './IconBtn.tsx';
import { NotificationDrawer, type Notice } from './NotificationDrawer.tsx';

/**
 * The bell and the one drawer behind it, as every screen's header carries them. The badge counts the unread
 * notices; a press opens the drawer under the bell, and the drawer's own close button shuts it. What a notice is,
 * and which issue the screen's banner already shows, is the screen's to decide: the bell only shows what it is given.
 */
export function NotificationBell({ notices, onOpen }: {
  notices: readonly Notice[];
  /** A notice was pressed. */
  onOpen?: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const unread = notices.filter((n) => !n.read).length;
  return (
    <span data-kit="notification-bell" className="relative">
      <IconBtn icon="bell" label="Notifications" variant="secondary" badge={unread} aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <span className="absolute right-0 top-full mt-2 z-10 w-[min(24rem,calc(100vw-2rem))]">
          <NotificationDrawer notices={notices} onClose={() => setOpen(false)} onOpen={onOpen} />
        </span>
      )}
    </span>
  );
}
