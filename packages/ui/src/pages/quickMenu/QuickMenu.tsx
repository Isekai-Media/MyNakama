import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Btn, Card } from '@nakama/kit';
import { onQuickMenuOpen, QuickMenuModel, type MenuFacts, type MenuShell, type MenuSnap } from './menuModel.ts';
import { tauriMenuShell } from './menuShell.ts';
import { readQuickMenuFacts } from './facts.ts';
import { menuKeyAction, menuOrigin } from './place.ts';

/** The presenter draws this around the menu. That overlay already places per-frame positions; this file does not. */
export type QuickMenuPlace = (box: { x: number; y: number; children: ReactNode }) => ReactNode;

/**
 * The desktop quick menu: a short list beside the companion. Buttons call the model, which sends through the shell.
 * A primary click outside it, or Escape, closes it. The page mounts one of these and opens it from a right click.
 */

export function QuickMenuView({ state, onPick, onClose, viewport, place }: {
  state: MenuSnap;
  onPick: (id: string) => void;
  onClose: () => void;
  viewport: { width: number; height: number };
  place?: QuickMenuPlace;
}) {
  const menuNode = useRef<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (menuKeyAction(event.key) !== 'close') return;
      event.preventDefault();
      close.current();
    };
    const onPointer = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const menu = menuNode.current;
      if (menu && menu.contains(event.target as Node)) return;
      close.current();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    menuNode.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, []);
  const at = menuOrigin(state.x, state.y, viewport.width, viewport.height);
  const actions = state.rows.filter((row) => row.group === 'actions');
  const energies = state.rows.filter((row) => row.group === 'energy');
  const menu = (
    <div
      ref={menuNode}
      role="menu"
      tabIndex={-1}
      data-quick-menu=""
      className="flex w-full flex-col"
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <Card collapsible={false} title="Menu">
        {state.line && <p role="status" data-quick-menu-line="" className="text-caption text-ink-muted">{state.line}</p>}
        <MenuGroup title="Actions" rows={actions} onPick={onPick} />
        <MenuGroup title="Energy" rows={energies} onPick={onPick} />
      </Card>
    </div>
  );
  return place ? place({ x: at.x, y: at.y, children: menu }) : menu;
}

function MenuGroup({ title, rows, onPick }: { title: string; rows: MenuSnap['rows']; onPick: (id: string) => void }) {
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <p className="px-2 text-caption text-ink-muted">{title}</p>
      {rows.map((row) => (
        <Btn key={row.id} variant="quiet" size="sm" role="menuitem" data-menu-row={row.id} className="w-full justify-start" onClick={() => onPick(row.id)}>
          {row.label}
        </Btn>
      ))}
    </div>
  );
}

export function QuickMenu({ onOpenChange, onUndelivered, shell = tauriMenuShell, read, viewport, place }: {
  onOpenChange?: (open: boolean) => void;
  /** A pick that did not go through: the page puts this line on the reply panel. */
  onUndelivered?: (line: string) => void;
  shell?: MenuShell;
  read?: () => Promise<MenuFacts>;
  viewport?: { width: number; height: number };
  place?: QuickMenuPlace;
}) {
  const undelivered = useRef(onUndelivered);
  undelivered.current = onUndelivered;
  const modelRef = useRef<QuickMenuModel | null>(null);
  if (!modelRef.current) {
    modelRef.current = new QuickMenuModel(shell, read ?? (() => readQuickMenuFacts(shell)), (line) => undelivered.current?.(line));
  }
  const model = modelRef.current;
  const state = useSyncExternalStore(model.subscribe, model.get, model.get);
  const notify = useRef(onOpenChange);
  notify.current = onOpenChange;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current === state.open) return;
    wasOpen.current = state.open;
    notify.current?.(state.open);
  }, [state.open]);
  useEffect(() => onQuickMenuOpen((x, y) => model.open(x, y)), [model]);
  if (!state.open) return null;
  const size = viewport ?? { width: window.innerWidth, height: window.innerHeight };
  return <QuickMenuView state={state} onPick={(id) => void model.pick(id)} onClose={() => model.close()} viewport={size} place={place} />;
}
