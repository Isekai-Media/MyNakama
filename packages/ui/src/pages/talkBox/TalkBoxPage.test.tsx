import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { OUTCOME_LINES, PERSONA_ON_LINE, TalkBoxModel, TalkBoxView, VOICE_MISSING_LINE, NO_BRAIN_LINE, WAKE_NEEDS_MIC_LINE, wakeLocked, type TalkReads } from './TalkBoxPage.tsx';
import { TALK_MAX_CHARS, type SendOutcome, type TalkShell } from './talkShell.ts';

const READS: TalkReads = { name: 'Ember', noBrain: false, settings: { profile: 'desktop' }, personas: [{ id: 'ember', avatar: { enabled: true } }], mic: { on: false }, clis: [] };

function shellWith(send: (text: string) => Promise<SendOutcome>, over: Partial<TalkShell> = {}): TalkShell & { [k: string]: any } {
  return {
    send: vi.fn(send), toggle: vi.fn(async (_n, on) => ({ kind: 'done' as const, on })), open: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined), canSend: vi.fn(async () => true), onOpened: vi.fn(async () => () => undefined), ...over,
  };
}
const html = (m: TalkBoxModel) => renderToStaticMarkup(<TalkBoxView state={m.get()} model={m} />);

describe('test 15: no token, no daemon write from the page', () => {
  const files = ['TalkBoxPage.tsx', 'talkShell.ts', 'toggles.ts', 'TalkBubble.tsx'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8'));
  it('never names the token or signer commands', () => {
    for (const src of files) expect(src).not.toMatch(/panel_token|sign_moderation|panelToken|panelProof/);
  });
  it('invokes only the five talk commands (the persona switch is one more name for talk_toggle)', () => {
    const shell = files[1]!;
    expect([...shell.matchAll(/invoke<[^>]*>\('([a-z_]+)'/g)].map((m) => m[1]).sort())
      .toEqual(['talk_can_send', 'talk_close', 'talk_open', 'talk_send', 'talk_toggle']);
  });
  it('makes no fetch but GETs: no method, no body, no postConverse', () => {
    for (const src of files) {
      expect(src).not.toMatch(/method\s*:|body\s*:\s*JSON|postConverse|followMicWanted|putWanted/);
      for (const call of src.matchAll(/fetch\(([^)]*)\)/g)) expect(call[1]).not.toMatch(/,/);
    }
  });
});

describe('test 16: the reply is not shown in the box (the reply panel carries it)', () => {
  it('a reply clears the field and draws none of its words, markup or not', async () => {
    const reply = '<img src=x onerror=alert(1)> and [click](javascript:alert(1)) https://evil.example';
    const m = new TalkBoxModel(shellWith(async () => ({ kind: 'reply', text: reply })), async () => READS);
    m.type('hi');
    await m.send();
    const out = html(m);
    expect(m.get().text).toBe('');
    expect(out).not.toContain('data-talk-reply');
    expect(out).not.toContain('onerror');
    expect(out).not.toContain('evil.example');
    expect(out).not.toMatch(/<img|<a\b|href=/);
  });
});

describe('test 17: one send at a time, the cap, each outcome line', () => {
  it('Enter twice sends once', async () => {
    let release!: (o: SendOutcome) => void;
    const shell = shellWith(() => new Promise((r) => { release = r; }));
    const m = new TalkBoxModel(shell, async () => READS);
    m.type('hello there');
    expect(m.key('Enter')).toBe(true);
    expect(m.key('Enter')).toBe(true);
    expect(shell.send).toHaveBeenCalledTimes(1);
    expect(shell.send).toHaveBeenCalledWith('hello there');
    release({ kind: 'reply', text: 'hi' });
    await vi.waitFor(() => expect(m.get().sending).toBe(false));
    expect(m.get().text).toBe('');
  });
  it('refuses more than 4,000 characters in the field', () => {
    const m = new TalkBoxModel(shellWith(async () => ({ kind: 'silent' })), async () => READS);
    m.type('a'.repeat(TALK_MAX_CHARS));
    expect(m.get().text).toHaveLength(TALK_MAX_CHARS);
    m.type('a'.repeat(TALK_MAX_CHARS + 1));
    expect(m.get().text).toHaveLength(TALK_MAX_CHARS);
    expect(m.get().line).toBe(OUTCOME_LINES['too-long'].line);
  });
  it.each([
    ['busy', 'keeps', true],    // 409: the companion is speaking; the words stay (ruled)
    ['held', 'clears', false],  // 202: taken for review
    ['dropped', 'keeps', true], // 403: set aside; the words stay to be changed
  ] as const)('%s shows its one line and %s the text', async (kind, _w, keep) => {
    const m = new TalkBoxModel(shellWith(async () => ({ kind })), async () => READS);
    m.type('my words');
    await m.send();
    expect(m.get().line).toBe(OUTCOME_LINES[kind].line);
    expect(m.get().text).toBe(keep ? 'my words' : '');
    expect(html(m)).toContain(OUTCOME_LINES[kind].line.replace(/'/g, '&#x27;'));
  });
  it('an empty or blank field sends nothing', async () => {
    const shell = shellWith(async () => ({ kind: 'silent' }));
    const m = new TalkBoxModel(shell, async () => READS);
    m.type('   ');
    await m.send();
    expect(shell.send).not.toHaveBeenCalled();
  });
});

describe('the box', () => {
  it('has no header and no close button: the bubble holds the switches and the field only', () => {
    const out = html(new TalkBoxModel(shellWith(async () => ({ kind: 'silent' })), async () => READS));
    expect(out).toContain('data-talk-bubble');
    expect(out).not.toMatch(/<h2|aria-label="Close"|Talk to/);
  });
  it('the field starts one line tall, grows to five, then scrolls inside; the box itself never scrolls', () => {
    const out = html(new TalkBoxModel(shellWith(async () => ({ kind: 'silent' })), async () => READS));
    const field = out.match(/<textarea[^>]*>/)?.[0] ?? '';
    expect(field).toContain('rows="1"');
    expect(field).toContain('field-sizing-content');
    expect(field).toContain('max-h-[calc(5lh+1rem+2px)]');
    expect(field).toContain('overflow-y-auto');
    expect(field).toContain('resize-none');
    const box = out.match(/<div data-talk-box=""[^>]*>/)?.[0] ?? '';
    expect(box).toContain('overflow-hidden');
    expect(out.match(/overflow-(?:y-)?auto|overflow-scroll/g)).toEqual(['overflow-y-auto']);
  });
  it('Enter sends and hides the box; Shift+Enter is a new line; Enter on an empty field hides nothing', async () => {
    const shell = shellWith(async () => ({ kind: 'reply', text: 'ok' }));
    const m = new TalkBoxModel(shell, async () => READS);
    expect(m.key('Enter')).toBe(true);
    expect(shell.close).not.toHaveBeenCalled();
    m.type('hello');
    expect(m.key('Enter', true)).toBe(false);
    expect(shell.send).not.toHaveBeenCalled();
    expect(m.key('Enter')).toBe(true);
    expect(shell.send).toHaveBeenCalledWith('hello');
    expect(shell.close).toHaveBeenCalledTimes(1);
  });
  it('a press outside the bubble hides the box; a press inside it does not', () => {
    const shell = shellWith(async () => ({ kind: 'silent' }));
    const m = new TalkBoxModel(shell, async () => READS);
    const view = TalkBoxView({ state: m.get(), model: m });
    const press = view.props.onPointerDown as (e: { target: unknown; currentTarget: unknown }) => void;
    const inside = {};
    press({ target: inside, currentTarget: view });
    expect(shell.close).not.toHaveBeenCalled();
    press({ target: view, currentTarget: view });
    expect(shell.close).toHaveBeenCalledTimes(1);
  });
  it('Wake by name switches on only while the mic is on; off is always allowed', async () => {
    const rest = { persona: true, voice: true, 'quiet-hours': false } as const;
    expect(wakeLocked({ ...rest, mic: false, wake: false })).toBe(true);
    expect(wakeLocked({ ...rest, mic: null, wake: false })).toBe(true);
    expect(wakeLocked({ ...rest, mic: true, wake: false })).toBe(false);
    expect(wakeLocked({ ...rest, mic: false, wake: true })).toBe(false);
    const shell = shellWith(async () => ({ kind: 'silent' }), { toggle: vi.fn(async (_n, on) => ({ kind: 'done' as const, on })) });
    const m = new TalkBoxModel(shell, async () => ({ ...READS, settings: { profile: 'desktop', conversation: { wake: { enabled: false } as never } } }));
    await m.refresh();
    expect(m.get().toggles.mic).toBe(false);
    expect(html(m)).toMatch(/data-talk-toggle="wake"[^>]*>(?:(?!data-talk-toggle=).)*disabled/s);
    await m.flip('wake', true);
    expect(shell.toggle).not.toHaveBeenCalled();
    expect(m.get().line).toBe(WAKE_NEEDS_MIC_LINE);
    await m.flip('mic', true);
    await m.flip('wake', true);
    expect(shell.toggle).toHaveBeenLastCalledWith('wake', true);
    expect(m.get().toggles.wake).toBe(true);
  });
  it('Escape closes through the shell', () => {
    const shell = shellWith(async () => ({ kind: 'silent' }));
    const m = new TalkBoxModel(shell, async () => READS);
    expect(m.key('Escape')).toBe(true);
    expect(shell.close).toHaveBeenCalledTimes(1);
    expect(m.key('a')).toBe(false);
  });
  it('with no brain: one line and the one-click fix to Brain settings', async () => {
    const shell = shellWith(async () => ({ kind: 'no-brain' }));
    const m = new TalkBoxModel(shell, async () => ({ ...READS, noBrain: true }));
    await m.refresh();
    expect(html(m)).toContain(NO_BRAIN_LINE);
    m.fixBrain();
    expect(shell.open).toHaveBeenCalledWith('brain-settings');
  });
  it('with no token (an attached daemon) it says it cannot send and disables the field', async () => {
    const m = new TalkBoxModel(shellWith(async () => ({ kind: 'no-token' }), { canSend: vi.fn(async () => false) }), async () => READS);
    await m.refresh();
    expect(m.get().canSend).toBe(false);
    const out = html(m);
    expect(out).toContain('data-talk-cannot-send');
    expect(out).toMatch(/<textarea[^>]*disabled/);
  });
  it('draws the switches in order, then Open Nakama, which opens the main window', () => {
    const shell = shellWith(async () => ({ kind: 'silent' }));
    const m = new TalkBoxModel(shell, async () => READS);
    const out = html(m);
    const at = ['data-talk-toggle="persona"', 'data-talk-toggle="mic"', 'data-talk-toggle="wake"', 'data-talk-toggle="voice"', 'data-talk-toggle="quiet-hours"', 'Open Nakama'].map((s) => out.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    m.openNakama();
    expect(shell.open).toHaveBeenCalledWith('nakama');
  });
  it('a flip asks the shell by name and shows the shell answer', async () => {
    const shell = shellWith(async () => ({ kind: 'silent' }), { toggle: vi.fn(async () => ({ kind: 'voice-not-installed' as const })) });
    const m = new TalkBoxModel(shell, async () => READS);
    await m.refresh();
    await m.flip('mic', true);
    expect(shell.toggle).toHaveBeenCalledWith('mic', true);
    expect(m.get().line).toBe(VOICE_MISSING_LINE);
    shell.toggle = vi.fn(async (_n, on) => ({ kind: 'done' as const, on }));
    await m.flip('mic', true);
    await m.flip('wake', true);
    expect(m.get().toggles.wake).toBe(true);
  });
});

describe('the persona is off', () => {
  it('a typed sentence with the persona off says so in the box, keeps the words, and shows the switch off', async () => {
    const m = new TalkBoxModel(shellWith(async () => ({ kind: 'persona-off' })), async () => READS);
    await m.refresh();
    m.type('hello');
    await m.send();
    expect(m.get().line).toBe(OUTCOME_LINES['persona-off'].line);
    expect(m.get().line).toMatch(/switched off/i);
    expect(m.get().line).toMatch(/Persona switch/);
    expect(m.get().line).not.toMatch(/did not go through|lost my thought/i);
    expect(m.get().text).toBe('hello');
    expect(m.get().toggles.persona).toBe(false);
  });

  it('just switched on, a sentence sent while it wakes says so and keeps the words', async () => {
    const m = new TalkBoxModel(shellWith(async () => ({ kind: 'waking' })), async () => READS);
    m.type('hello');
    await m.send();
    expect(m.get().line).toBe(OUTCOME_LINES.waking.line);
    expect(m.get().line).toMatch(/waking up/i);
    expect(m.get().text).toBe('hello');
  });

  it('the switch shows the real state, sits first on its own row, and turns the persona on and off through the shell', async () => {
    const shell = shellWith(async () => ({ kind: 'silent' }));
    const m = new TalkBoxModel(shell, async () => READS);
    await m.refresh();
    expect(m.get().toggles.persona).toBe(false);
    const off = html(m);
    expect(off).toMatch(/data-talk-toggle="persona"[^>]*data-on="false"/);
    expect(off).toMatch(/<span class="[^"]*col-span-2[^"]*" data-talk-toggle="persona"/);
    await m.flip('persona', true);
    expect(shell.toggle).toHaveBeenCalledWith('persona', true);
    expect(m.get().toggles.persona).toBe(true);
    expect(m.get().line).toBe(PERSONA_ON_LINE);
    expect(html(m)).toMatch(/data-talk-toggle="persona"[^>]*data-on="true"/);
    await m.flip('persona', false);
    expect(shell.toggle).toHaveBeenLastCalledWith('persona', false);
    expect(m.get().toggles.persona).toBe(false);
  });

  it('a persona that would not come on says so and keeps its state', async () => {
    const m = new TalkBoxModel(shellWith(async () => ({ kind: 'silent' }), { toggle: vi.fn(async () => ({ kind: 'failed' as const })) }), async () => READS);
    await m.refresh();
    await m.flip('persona', true);
    expect(m.get().toggles.persona).toBe(false);
    expect(m.get().line).toBe('Persona did not change.');
  });

  it('after switching on, the next sentence gets the real reply (the reply panel carries it)', async () => {
    let on = false;
    const shell = shellWith(async () => (on ? { kind: 'reply', text: 'Hi there!' } : { kind: 'persona-off' }), {
      toggle: vi.fn(async (_n, next) => { on = next; return { kind: 'done' as const, on: next }; }),
    });
    const m = new TalkBoxModel(shell, async () => READS);
    await m.refresh();
    m.type('hello');
    await m.send();
    expect(m.get().line).toBe(OUTCOME_LINES['persona-off'].line);
    await m.flip('persona', true);
    await m.send();
    expect(shell.send).toHaveBeenLastCalledWith('hello');
    expect(m.get().text).toBe('');
    expect(m.get().line).toBe(null); // the reply itself is on the reply panel, not in the box
  });
});
