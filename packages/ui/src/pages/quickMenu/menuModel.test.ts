import { describe, expect, it, vi } from 'vitest';
import { NO_BRAIN_LINE, OUTCOME_LINES } from '../talkBox/TalkBoxPage.tsx';
import type { SendOutcome } from '../talkBox/talkShell.ts';
import { readFileSync } from 'node:fs';
import { PICK_FAILED_LINE, PICK_PERSONA_OFF_LINE, PICK_WAKING_LINE, pickWentThrough, QuickMenuModel, type MenuFacts, type MenuShell } from './menuModel.ts';

const flier = { locomotion: { flight: { forward: 'fly' } }, energy: { idle: 'a', calm: 'b', lively: 'c', hyper: 'd' } };
const walker = { energy: { idle: 'a', calm: 'b', lively: 'c', hyper: 'd' } };

function facts(over: Partial<MenuFacts> = {}): MenuFacts {
  return { noBrain: false, canSend: true, unread: false, manifest: walker, ...over };
}

function rig(send: (text: string) => Promise<SendOutcome> = async () => ({ kind: 'reply', text: 'ok' }), readFacts = facts()) {
  let resolveRead!: (value: MenuFacts) => void;
  const read = vi.fn(() => new Promise<MenuFacts>((resolve) => { resolveRead = resolve; }));
  const shell: MenuShell = { send: vi.fn(send), canSend: vi.fn(async () => true) };
  const told: string[] = [];
  const model = new QuickMenuModel(shell, read, (line) => told.push(line));
  return {
    model, shell, read, readFacts, told,
    opened: () => { resolveRead(readFacts); return Promise.resolve(); },
  };
}

describe('quick menu model', () => {
  it('opens beside the click with walker rows until the package is read, then the package rows', async () => {
    const { model, opened } = rig(async () => ({ kind: 'reply', text: 'ok' }), facts({ manifest: flier }));
    model.open(20, 30);
    expect(model.get().open).toBe(true);
    expect(model.get().x).toBe(20);
    expect(model.get().rows.map((row) => row.label)).not.toContain('Fly up');
    await opened();
    expect(model.get().rows.map((row) => row.label)).toContain('Fly up');
    expect(model.get().rows.map((row) => row.label)).toContain('Land');
  });

  it('a walker package never grows flying rows', async () => {
    const { model, opened } = rig();
    model.open(1, 2);
    await opened();
    expect(model.get().rows.map((row) => row.label)).not.toContain('Fly up');
    expect(model.get().rows.map((row) => row.label)).not.toContain('Land');
  });

  it('choosing a row closes the menu at once, then sends its sentence through the shell', async () => {
    let release!: (outcome: SendOutcome) => void;
    const { model, shell, opened } = rig(() => new Promise((resolve) => { release = resolve; }));
    model.open(1, 2);
    await opened();
    const seen: boolean[] = [];
    model.subscribe(() => seen.push(model.get().open));
    const sent = model.pick('move-left');
    expect(model.get().open).toBe(false);
    expect(seen).toEqual([false]);
    expect(shell.send).toHaveBeenCalledTimes(1);
    expect(shell.send).toHaveBeenCalledWith('Move left a little.');
    release({ kind: 'reply', text: 'moving' });
    await sent;
    expect(model.get().open).toBe(false);
    expect(model.lastSend()).toBe('Sent.');
  });

  it('an energy row sends the energy sentence, not a second command', async () => {
    const { model, shell, opened } = rig(async () => ({ kind: 'silent' }));
    model.open(1, 2);
    await opened();
    await model.pick('energy-calm');
    expect(shell.send).toHaveBeenCalledWith('Set your energy to calm.');
    expect(model.get().open).toBe(false);
    expect(model.lastSend()).toBe(OUTCOME_LINES.silent.line);
  });

  it('with no Brain, the menu says so when it opens', async () => {
    const { model, opened } = rig(async () => ({ kind: 'reply', text: 'no' }), facts({ noBrain: true }));
    model.open(1, 2);
    await opened();
    expect(model.get().line).toBe(NO_BRAIN_LINE);
  });

  it('when this launch cannot send, the menu says so instead of staying blank', async () => {
    const { model, opened } = rig(async () => ({ kind: 'reply', text: 'no' }), facts({ canSend: false }));
    model.open(1, 2);
    await opened();
    expect(model.get().line).toBe(OUTCOME_LINES['no-token'].line);
  });

  it('a Brain that does not answer still closes the menu, and the outcome is kept', async () => {
    const { model, opened } = rig(async () => ({ kind: 'no-brain' }));
    model.open(1, 2);
    await opened();
    await model.pick('come-here');
    expect(model.get().open).toBe(false);
    expect(model.lastSend()).toBe(OUTCOME_LINES['no-brain'].line);
  });

  it('a pick that did not go through is told on the reply panel as one plain line; one that went through tells nothing', async () => {
    for (const kind of ['failed', 'busy', 'in-flight', 'no-brain', 'no-token'] as const) {
      const { model, opened, told } = rig(async () => ({ kind }));
      model.open(1, 2);
      await opened();
      await model.pick('come-here');
      expect(model.get().open).toBe(false);
      expect(told).toEqual([PICK_FAILED_LINE]);
    }
    const thrown = rig(async () => { throw new Error('down'); });
    thrown.model.open(1, 2);
    await thrown.opened();
    await thrown.model.pick('do-a-trick');
    expect(thrown.told).toEqual(["Couldn't reach the brain, try again"]);
    for (const outcome of [{ kind: 'reply', text: 'ok' }, { kind: 'silent' }, { kind: 'held' }, { kind: 'dropped' }] as SendOutcome[]) {
      const { model, opened, told } = rig(async () => outcome);
      model.open(1, 2);
      await opened();
      await model.pick('come-here');
      expect(pickWentThrough(outcome)).toBe(true);
      expect(told).toEqual([]);
    }
  });

  it('a send that throws says it did not go through', async () => {
    const { model, opened } = rig(async () => { throw new Error('down'); });
    model.open(1, 2);
    await opened();
    await model.pick('do-a-trick');
    expect(model.get().open).toBe(false);
    expect(model.lastSend()).toBe(OUTCOME_LINES.failed.line);
  });

  it('a second pick while one send is out is not sent', async () => {
    let release!: (outcome: SendOutcome) => void;
    const { model, shell, opened } = rig(() => new Promise((resolve) => { release = resolve; }));
    model.open(1, 2);
    await opened();
    const first = model.pick('move-right');
    await model.pick('move-left');
    expect(shell.send).toHaveBeenCalledTimes(1);
    release({ kind: 'reply', text: 'ok' });
    await first;
  });

  it('close drops a package read that arrives late, and Escape is just close', async () => {
    const { model, opened } = rig(async () => ({ kind: 'reply', text: 'ok' }), facts({ noBrain: true, manifest: flier }));
    model.open(4, 5);
    model.close();
    await opened();
    expect(model.get().open).toBe(false);
    expect(model.get().line).toBeNull();
    expect(model.get().rows.map((row) => row.label)).not.toContain('Fly up');
  });
});

describe('a pick with the persona off', () => {
  async function pickWith(outcome: SendOutcome) {
    const { model, opened, told } = rig(async () => outcome);
    model.open(1, 2);
    await opened();
    await model.pick('come-here');
    return { model, told };
  }

  it('the persona off and the brain unreachable each get their own words on the reply panel', async () => {
    const off = await pickWith({ kind: 'persona-off' });
    expect(off.told).toEqual([PICK_PERSONA_OFF_LINE]);
    expect(off.model.get().open).toBe(false);
    expect(PICK_PERSONA_OFF_LINE).toMatch(/not switched on/i);
    expect(PICK_PERSONA_OFF_LINE).toMatch(/talk box/i);
    expect((await pickWith({ kind: 'waking' })).told).toEqual([PICK_WAKING_LINE]);
    expect((await pickWith({ kind: 'failed' })).told).toEqual([PICK_FAILED_LINE]);
    expect(new Set([PICK_PERSONA_OFF_LINE, PICK_WAKING_LINE, PICK_FAILED_LINE]).size).toBe(3);
    for (const line of [PICK_PERSONA_OFF_LINE, PICK_WAKING_LINE]) expect(line).not.toMatch(/lost my thought|reach the brain/i);
  });

  it('the panel line is the companion\'s own off line, word for word (the daemon speaks the same one)', () => {
    const daemon = readFileSync(new URL('../../../../daemon/src/avatar/conversation.ts', import.meta.url), 'utf8');
    const said = daemon.match(/export const PERSONA_OFF_LINE = "([^"]+)";/)?.[1];
    expect(said).toBe(PICK_PERSONA_OFF_LINE);
  });
});
