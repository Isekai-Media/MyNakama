import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Card } from './Card.tsx';
import type { IconName } from './icons.tsx';

/** What the Dialog can focus: the controls a person reaches with Tab. */
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** The control the dialog focuses first, when it is not simply the first one (a confirm's Cancel). */
export const DIALOG_INITIAL = 'data-dialog-initial';

/** The small shapes the focus rules need, so they are proven without a DOM. */
export interface Focusable { focus: () => void; isConnected?: boolean }
export interface FocusRoot {
  querySelector: (sel: string) => Focusable | null;
  querySelectorAll: (sel: string) => ArrayLike<Focusable>;
  contains: (node: unknown) => boolean;
}
export interface FocusDoc { activeElement: unknown }

export type DialogKey = { kind: 'cancel' } | { kind: 'focus'; index: number } | { kind: 'stay' } | null;

/** One key in the dialog: Escape cancels; Tab wraps at the ends and stays inside; anything else is the browser's.
 *  `index` is the focused control's place among `count`, or -1 when focus is not on one of them. */
export function dialogKey(key: { key: string; shiftKey: boolean }, count: number, index: number): DialogKey {
  if (key.key === 'Escape') return { kind: 'cancel' };
  if (key.key !== 'Tab') return null;
  if (count === 0) return { kind: 'stay' };
  if (key.shiftKey) return index <= 0 ? { kind: 'focus', index: count - 1 } : null;
  return index === -1 || index === count - 1 ? { kind: 'focus', index: 0 } : null;
}

const firstFocus = (root: FocusRoot): Focusable | null => root.querySelector(`[${DIALOG_INITIAL}]`) ?? root.querySelectorAll(FOCUSABLE)[0] ?? null;

/** Opening: remember who had focus, focus the marked control (else the first). The returned function is the close:
 *  focus goes back to the opener, if it is still on the page. */
export function enterDialog(root: FocusRoot, doc: FocusDoc): () => void {
  const opener = doc.activeElement as Focusable | null;
  firstFocus(root)?.focus();
  return () => {
    if (opener && opener.isConnected !== false && typeof opener.focus === 'function') opener.focus();
  };
}

/** After each render: focus that fell out of the dialog (the button that had it went away) comes back inside. */
export function keepFocusIn(root: FocusRoot, doc: FocusDoc): void {
  if (!root.contains(doc.activeElement)) firstFocus(root)?.focus();
}

/**
 * The modal: a scrim over the whole page and, on it, a kit Card that is an `alertdialog` named by its title and
 * described by its `description`. Focus moves in when it opens, Tab stays inside, Escape is `onCancel`, and focus goes
 * back to whatever opened it when it closes. A click on the scrim does nothing: the person answers the dialog.
 * `actions` is its row of buttons; mark the one that takes the first focus with `data-dialog-initial`, or the first
 * control takes it. In the browser it is placed on the body, so no parent's layout can clip or move it.
 */
export function Dialog({ open = true, title, description, icon, actions, onCancel, children }: {
  open?: boolean;
  title: string;
  /** The one line that says what is asked; the dialog's accessible description. */
  description?: string;
  icon?: IconName;
  actions?: ReactNode;
  /** Escape, and whatever the screen's own Cancel does. */
  onCancel: () => void;
  children?: ReactNode;
}) {
  const ids = useId();
  const titleId = `${ids}-title`;
  const descId = description ? `${ids}-desc` : undefined;
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    return enterDialog(panel.current as unknown as FocusRoot, document);
  }, [open]);
  useEffect(() => {
    if (open && panel.current) keepFocusIn(panel.current as unknown as FocusRoot, document);
  });

  if (!open) return null;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE));
    const step = dialogKey(e, items.length, items.indexOf(document.activeElement as HTMLElement));
    if (!step) return;
    e.preventDefault();
    if (step.kind === 'cancel') onCancel();
    else if (step.kind === 'focus') items[step.index]?.focus();
  };
  const layer = (
    <div data-kit="dialog" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-canvas/70">
      <div ref={panel} role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descId} onKeyDown={onKeyDown} className="w-full max-w-lg shadow-overlay rounded-card">
        <Card icon={icon} title={title} subtitle={description} titleId={titleId} subtitleId={descId} actions={actions} collapsible={false}>
          {children}
        </Card>
      </div>
    </div>
  );
  // The server render (and the kit's tests) have no body to place it on.
  return typeof document === 'undefined' ? layer : createPortal(layer, document.body);
}
