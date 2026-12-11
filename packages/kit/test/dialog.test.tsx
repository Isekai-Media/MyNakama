/** The kit's Dialog and ConfirmDialog (the kit's one shared "are you sure"): an alertdialog named by
 *  its title and described by its question, Escape cancels, focus is trapped inside and handed back to the opener,
 *  and the confirm's Cancel takes the first focus. The kit has no DOM in its tests, so the focus rules are pure
 *  functions over a small element shape, and the markup is read from the server render. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog, Dialog, dialogKey, enterDialog, keepFocusIn, type FocusDoc, type FocusRoot } from '../src/index.ts';

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const idOf = (markup: string, attr: string) => markup.match(new RegExp(`${attr}="([^"]+)"`))?.[1];

/** A focusable stand-in: it records being focused and says whether it is inside the dialog. */
function el(name: string, log: string[], inside = true) {
  return { name, inside, isConnected: true, focus: () => log.push(name) };
}
type El = ReturnType<typeof el>;
function root(items: El[], initial?: El): FocusRoot {
  return {
    querySelector: (sel: string) => (sel.includes('data-dialog-initial') ? initial ?? null : null),
    querySelectorAll: () => items,
    contains: (n: unknown) => !!n && (n as El).inside === true,
  } as unknown as FocusRoot;
}

describe('the Dialog', () => {
  it('is a modal alertdialog whose name is its title and whose description is its body line', () => {
    const m = html(<Dialog title="Delete this folder?" description="It goes for good." onCancel={() => {}}><p>body</p></Dialog>);
    expect(m).toContain('role="alertdialog"');
    expect(m).toContain('aria-modal="true"');
    const labelled = idOf(m, 'aria-labelledby');
    const described = idOf(m, 'aria-describedby');
    expect(labelled).toBeTruthy();
    expect(described).toBeTruthy();
    expect(m).toMatch(new RegExp(`<h2 id="${labelled}"[^>]*>Delete this folder\\?</h2>`));
    expect(m).toMatch(new RegExp(`<p id="${described}"[^>]*>It goes for good.</p>`));
    expect(m).toContain('<p>body</p>');
    expect(m).toContain('data-kit="card"');
  });

  it('has no description reference when it has no description, and renders nothing when closed', () => {
    expect(html(<Dialog title="Hi" onCancel={() => {}}>x</Dialog>)).not.toContain('aria-describedby');
    expect(html(<Dialog open={false} title="Hi" onCancel={() => {}}>x</Dialog>)).toBe('');
  });

  it('covers the page with a scrim from the theme, above everything', () => {
    const m = html(<Dialog title="Hi" onCancel={() => {}}>x</Dialog>);
    for (const s of ['data-kit="dialog"', 'fixed inset-0', 'z-50', 'bg-canvas/']) expect(m).toContain(s);
  });
});

describe('the Dialog keys', () => {
  it('Escape cancels', () => {
    expect(dialogKey({ key: 'Escape', shiftKey: false }, 2, 0)).toEqual({ kind: 'cancel' });
  });

  it('Tab on the last control wraps to the first, Shift+Tab on the first wraps to the last', () => {
    expect(dialogKey({ key: 'Tab', shiftKey: false }, 3, 2)).toEqual({ kind: 'focus', index: 0 });
    expect(dialogKey({ key: 'Tab', shiftKey: true }, 3, 0)).toEqual({ kind: 'focus', index: 2 });
  });

  it('Tab in the middle is the browser\'s, and focus outside the controls comes back to the first', () => {
    expect(dialogKey({ key: 'Tab', shiftKey: false }, 3, 1)).toBeNull();
    expect(dialogKey({ key: 'Tab', shiftKey: false }, 3, -1)).toEqual({ kind: 'focus', index: 0 });
    expect(dialogKey({ key: 'Tab', shiftKey: true }, 3, -1)).toEqual({ kind: 'focus', index: 2 });
  });

  it('with nothing to focus, Tab stays put; other keys are not the dialog\'s', () => {
    expect(dialogKey({ key: 'Tab', shiftKey: false }, 0, -1)).toEqual({ kind: 'stay' });
    expect(dialogKey({ key: 'Enter', shiftKey: false }, 2, 0)).toBeNull();
  });
});

describe('the Dialog focus', () => {
  it('on open focuses the marked control (else the first), and on close hands focus back to the opener', () => {
    const log: string[] = [];
    const opener = el('opener', log, false);
    const [yes, cancel] = [el('yes', log), el('cancel', log)];
    const doc = { activeElement: opener } as unknown as FocusDoc;
    const leave = enterDialog(root([yes, cancel], cancel), doc);
    expect(log).toEqual(['cancel']);
    leave();
    expect(log).toEqual(['cancel', 'opener']);

    const log2: string[] = [];
    enterDialog(root([el('first', log2), el('second', log2)]), { activeElement: null } as unknown as FocusDoc)();
    expect(log2).toEqual(['first']);
  });

  it('does not hand focus back to an opener that left the page', () => {
    const log: string[] = [];
    const opener = { ...el('opener', log, false), isConnected: false };
    enterDialog(root([el('only', log)]), { activeElement: opener } as unknown as FocusDoc)();
    expect(log).toEqual(['only']);
  });

  it('pulls focus back inside when it fell out (the button that had it went away)', () => {
    const log: string[] = [];
    const cancel = el('cancel', log);
    keepFocusIn(root([cancel], cancel), { activeElement: el('body', log, false) } as unknown as FocusDoc);
    expect(log).toEqual(['cancel']);
    keepFocusIn(root([cancel], cancel), { activeElement: cancel } as unknown as FocusDoc);
    expect(log).toEqual(['cancel']);
  });
});

describe('the ConfirmDialog', () => {
  const base = { title: 'Delete this folder?', question: 'Delete "games" and the 2 files in it?', onConfirm: () => {}, onCancel: () => {} };

  it('asks its question, lists what goes, and has a danger Yes and a Cancel, Cancel marked for the first focus', () => {
    const m = html(<ConfirmDialog {...base} list={{ label: 'The files that go', items: ['games/a', 'games/b'], more: 'and 3 more' }} />);
    expect(m).toContain('role="alertdialog"');
    expect(m).toContain('>Delete &quot;games&quot; and the 2 files in it?</p>');
    expect(m).toContain('aria-label="The files that go"');
    for (const s of ['>games/a</li>', '>games/b</li>', '>and 3 more</li>']) expect(m).toContain(s);
    const buttons = [...m.matchAll(/<button[^>]*>.*?<\/button>/g)].map((b) => b[0]);
    expect(buttons).toHaveLength(2);
    expect(buttons.find((b) => b.includes('>Yes<'))).toContain('bg-action');
    expect(buttons.find((b) => b.includes('>Cancel<'))).toContain('data-dialog-initial');
  });

  it('takes its own words for Yes and Cancel, and shows no Yes when there is nothing left to confirm', () => {
    const m = html(<ConfirmDialog {...base} confirmLabel="Delete" cancelLabel="Keep" />);
    expect(m).toContain('>Delete</button>');
    expect(m).toContain('>Keep</button>');
    const noYes = html(<ConfirmDialog {...base} onConfirm={undefined} />);
    expect(noYes).not.toContain('>Yes<');
    expect(noYes).toContain('>Cancel</button>');
  });

  it('busy holds both buttons; extra lines sit in the body; the kit names no notes or folders', async () => {
    const m = html(<ConfirmDialog {...base} busy><p>One more line.</p></ConfirmDialog>);
    expect(m.match(/disabled=""/g)).toHaveLength(2);
    expect(m).toContain('<p>One more line.</p>');
    const { readFileSync } = await import('node:fs');
    for (const f of ['Dialog.tsx', 'ConfirmDialog.tsx']) {
      const src = readFileSync(new URL(`../src/components/${f}`, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/\bnotes?\b|\bfolders?\b|notebook/i);
    }
  });

  it('Yes and Cancel call back', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const tree = ConfirmDialog({ ...base, onConfirm, onCancel }) as React.ReactElement<{ actions: React.ReactElement<{ children: React.ReactElement<{ onClick: () => void; children: string }>[] }> }>;
    const buttons = tree.props.actions.props.children.filter(Boolean);
    buttons.find((b) => b.props.children === 'Yes')!.props.onClick();
    buttons.find((b) => b.props.children === 'Cancel')!.props.onClick();
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
