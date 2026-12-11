import { describe, expect, it, vi } from 'vitest';
import { bindPtySocket, resolvePtySource, type PtySource } from './pty.js';

/** A ws-shaped socket double: records what the route sends, lets the test send messages in. */
function fakeSocket() {
  const handlers = new Map<string, ((...args: unknown[]) => void)[]>();
  const sock = {
    readyState: 1,
    sent: [] as string[],
    closed: false,
    send(data: string) { this.sent.push(data); },
    close() { this.closed = true; },
    ping: () => undefined,
    terminate: () => undefined,
    on(event: string, fn: (...args: unknown[]) => void) { handlers.set(event, [...(handlers.get(event) ?? []), fn]); },
    emit(event: string, ...args: unknown[]) { for (const fn of handlers.get(event) ?? []) fn(...args); },
  };
  return sock;
}

function fakeSource(snapshot = 'tail') {
  const listeners = new Set<(chunk: string) => void>();
  const source = {
    snapshot,
    write: vi.fn(),
    resize: vi.fn(),
    onData(l: (chunk: string) => void) { listeners.add(l); return () => listeners.delete(l); },
    push(chunk: string) { for (const l of listeners) l(chunk); },
    get listeners() { return listeners.size; },
  };
  return source;
}

describe('pty route — the terminal socket', () => {
  it('a persona terminal sends the tail, streams chunks, and forwards typed input (unchanged)', () => {
    const sock = fakeSocket(), src = fakeSource();
    bindPtySocket(sock, src, { label: 'p', acceptInput: true });
    expect(sock.sent[0]).toBe('tail');
    src.push('chunk');
    expect(sock.sent[1]).toBe('chunk');
    sock.emit('message', JSON.stringify({ type: 'input', data: 'y' }));
    expect(src.write).toHaveBeenCalledWith('y');
    sock.emit('close');
    expect(src.listeners).toBe(0);
  });

  it('a role terminal (the voice CLI) is a viewer: input never reaches its stdin, resize still applies', () => {
    const sock = fakeSocket(), src = fakeSource();
    bindPtySocket(sock, src, { label: 'p.conversation', acceptInput: false });
    sock.emit('message', JSON.stringify({ type: 'input', data: '/exit\r' }));
    sock.emit('message', JSON.stringify({ type: 'resize', cols: 100, rows: 30 }));
    expect(src.write).not.toHaveBeenCalled();
    expect(src.resize).toHaveBeenCalledWith(100, 30);
    sock.emit('close');
  });

  it('a resize frame can never carry input: its size is read and anything else it holds reaches no stdin', () => {
    for (const acceptInput of [false, true]) { // a viewer's socket and the persona's own
      const sock = fakeSocket(), src = fakeSource();
      bindPtySocket(sock, src, { label: acceptInput ? 'p' : 'p.conversation', acceptInput });
      for (const frame of [
        { type: 'resize', cols: 100, rows: 30, data: '/exit\r' },
        { type: 'resize', cols: 100, rows: 30, input: 'rm -rf ~\r', text: 'y\r' },
        { type: 'resize', cols: '/exit\r', rows: 30 },
        { type: 'resize', cols: 100, rows: 30, type2: 'input', data: 'y' },
      ]) sock.emit('message', JSON.stringify(frame));
      expect(src.write).not.toHaveBeenCalled();
      expect(src.resize.mock.calls).toEqual([[100, 30], [100, 30], [100, 30]]); // the malformed size is dropped
      sock.emit('close');
    }
  });

  it('resolves a manager persona first, a pool role terminal second, and nothing else', () => {
    const main = fakeSource('main'), role = fakeSource('role');
    const deps = {
      manager: { get: (id: string) => (id === 'tovar' ? (main as unknown as PtySource) : undefined) },
      roleTerminal: (id: string) => (id === 'tovar.conversation' ? (role as unknown as PtySource) : undefined),
    };
    expect(resolvePtySource('tovar', deps)).toEqual({ source: main, acceptInput: true });
    expect(resolvePtySource('tovar.conversation', deps)).toEqual({ source: role, acceptInput: false });
    expect(resolvePtySource('nobody', deps)).toBeNull();
    expect(resolvePtySource('tovar.conversation', { manager: deps.manager })).toBeNull();
  });
});

describe('pty route: a held conversation session shown as its real terminal', () => {
  it('a view with no way in takes no input and no resize, whatever the page sends', () => {
    const listeners = new Set<(chunk: string) => void>();
    const view = { snapshot: 'screen so far', onData(l: (chunk: string) => void) { listeners.add(l); return () => listeners.delete(l); } };
    const resolved = resolvePtySource('tovar.conversation', { manager: { get: () => undefined }, roleTerminal: () => view })!;
    expect(resolved.acceptInput).toBe(false);
    const sock = fakeSocket();
    bindPtySocket(sock, resolved.source, { label: 'tovar.conversation', acceptInput: resolved.acceptInput });
    expect(sock.sent).toEqual(['screen so far']);
    for (const frame of [{ type: 'input', data: '/exit\r' }, { type: 'resize', cols: 80, rows: 20 }, { type: 'paste', data: 'x' }]) {
      expect(() => sock.emit('message', JSON.stringify(frame))).not.toThrow();
    }
    for (const l of listeners) l('chunk');
    expect(sock.sent).toEqual(['screen so far', 'chunk']);
    sock.emit('close');
    expect(listeners.size).toBe(0);
  });
});

describe('pty route: a Brain question at start takes three buttons, gated by the daemon', () => {
  const UP = '\x1b[A', DOWN = '\x1b[B', ENTER = '\r';
  /** A role terminal whose session may be asking: `asking` is the daemon's own state, `pressQuestionKey` its gated write. */
  function brainSource(asking = true) {
    const state = { asking };
    const src = {
      ...fakeSource('Adding a new directory: …'),
      startQuestion: () => (state.asking ? { kind: 'folder', words: 'Claude is asking whether to trust a folder: C:\notes.' } : undefined),
      pressQuestionKey: vi.fn((_data: string) => state.asking),
    };
    return { src, state };
  }
  const input = (sock: ReturnType<typeof fakeSocket>, data: unknown) => sock.emit('message', JSON.stringify({ type: 'input', data }));

  it('RED: while a question is up, Up, Down and Enter reach the session\'s own press, and never its stdin', () => {
    const { src } = brainSource();
    const sock = fakeSocket();
    bindPtySocket(sock, src as unknown as PtySource, { label: 'tovar.conversation', acceptInput: false });
    for (const key of [UP, DOWN, ENTER]) input(sock, key);
    expect(src.pressQuestionKey.mock.calls).toEqual([[UP], [DOWN], [ENTER]]);
    expect(src.write).not.toHaveBeenCalled();
    sock.emit('close');
  });

  it('RED: any other input is refused, even while a question is up: no text, no paste, no other key', () => {
    const { src } = brainSource();
    const sock = fakeSocket();
    bindPtySocket(sock, src as unknown as PtySource, { label: 'tovar.conversation', acceptInput: false });
    for (const data of ['y', 'yes\r', '1', `${UP}${UP}`, `${ENTER}${ENTER}`, '\x1b[C', '\x1b', '\x03', '\n', ' ', `${DOWN}\r`, 42, null]) input(sock, data);
    sock.emit('message', JSON.stringify({ type: 'paste', data: ENTER }));
    expect(src.pressQuestionKey).not.toHaveBeenCalled();
    expect(src.write).not.toHaveBeenCalled();
    sock.emit('close');
  });

  it('RED: with no question up (the Brain is running), a button press reaches nothing', () => {
    const { src } = brainSource(false);
    const sock = fakeSocket();
    bindPtySocket(sock, src as unknown as PtySource, { label: 'tovar.conversation', acceptInput: false });
    for (const key of [UP, DOWN, ENTER]) input(sock, key);
    expect(src.pressQuestionKey).not.toHaveBeenCalled();
    expect(src.write).not.toHaveBeenCalled();
    sock.emit('close');
  });

  it('RED: a second client cannot answer once the gate closes', () => {
    const { src, state } = brainSource();
    const one = fakeSocket(), two = fakeSocket();
    bindPtySocket(one, src as unknown as PtySource, { label: 'tovar.conversation', acceptInput: false });
    bindPtySocket(two, src as unknown as PtySource, { label: 'tovar.conversation', acceptInput: false });
    input(one, ENTER);
    expect(src.pressQuestionKey).toHaveBeenCalledTimes(1);
    state.asking = false; // the composer appeared: the session's question is gone
    input(two, ENTER);
    input(one, ENTER);
    expect(src.pressQuestionKey).toHaveBeenCalledTimes(1);
    expect(src.write).not.toHaveBeenCalled();
    one.emit('close'); two.emit('close');
  });

  it('the persona\'s own terminal (the chat CLI) is unchanged: it still takes typed input', () => {
    const sock = fakeSocket(), src = fakeSource();
    bindPtySocket(sock, src, { label: 'tovar', acceptInput: true });
    input(sock, 'y');
    expect(src.write).toHaveBeenCalledWith('y');
    sock.emit('close');
  });
});
