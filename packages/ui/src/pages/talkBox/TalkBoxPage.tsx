import { useEffect, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react';
import { Btn, Toggle, type IconName } from '@nakama/kit';
import { MIC_WANTED_ROUTE } from '@nakama/contracts/voice';
import { getSettings } from '../../api/settings.ts';
import { listPersonas } from '../../api/personas.ts';
import { getClis } from '../../api/avatar.ts';
import { getOnboarding } from '../../api/onboarding.ts';
import { daemonHttpUrl } from '../../lib/daemon.ts';
import { tauriTalkShell, TALK_MAX_CHARS, type SendOutcome, type TalkShell } from './talkShell.ts';
import { GrowField, TalkBubble } from './TalkBubble.tsx';
import { readToggles, TALK_TOGGLES, TOGGLE_HINTS, TOGGLE_LABELS, toggleAsk, type ToggleSources, type ToggleStates, type TalkToggle } from './toggles.ts';

/**
 * THE TALK BOX: a speech bubble above the desktop companion, in its own small
 * window (`nakama-talk`). No header and no close button: a row of quick switches on top, one field
 * below that grows to about five lines and then scrolls inside itself. Enter sends and hides the box, Escape hides it,
 * and a click outside the bubble hides it (inside the window here; anywhere else, the shell hides it when the box loses
 * the keyboard). The reply is not shown here: the reply panel beside the companion carries it. Every write goes
 * through the shell (`talkShell.ts`); the page only reads the daemon's open answers. It opens only from a click on the
 * companion (the shell's `presenter_talk`).
 */

/** What the box reads when it opens: the switches' sources, the companion's name and whether a Brain is chosen. */
export interface TalkReads extends ToggleSources {
  name: string | null;
  noBrain: boolean;
}

async function readMic(): Promise<{ on: boolean } | null> {
  const res = await fetch(daemonHttpUrl(MIC_WANTED_ROUTE));
  if (!res.ok) return null;
  const body = (await res.json()) as { on?: unknown };
  return typeof body.on === 'boolean' ? { on: body.on } : null;
}

/** The open reads, each allowed to fail on its own (its switch then shows disabled). */
async function readTalk(): Promise<TalkReads> {
  const [settings, personas, clis, mic, onboarding] = await Promise.all([
    getSettings().catch(() => null),
    listPersonas().catch(() => null),
    getClis().then((r) => r.clis).catch(() => null),
    readMic().catch(() => null),
    getOnboarding().catch(() => null),
  ]);
  const companion = personas ? (personas.find((p) => p.avatar?.enabled) ?? personas[0]) : undefined;
  return {
    settings: settings?.settings ?? null,
    personas,
    clis,
    mic,
    name: companion?.displayName || companion?.name || null,
    noBrain: (onboarding as { brain?: unknown } | null)?.brain === 'none',
  };
}

/** The one line each end of a send shows, and whether the typed text stays in the field. */
export const OUTCOME_LINES: Readonly<Record<Exclude<SendOutcome['kind'], 'reply'>, { line: string; keep: boolean }>> = {
  silent: { line: 'It heard you and chose to stay quiet.', keep: false },
  busy: { line: 'It is speaking right now. Your words are still here: send them when it is done.', keep: true },
  held: { line: 'Held for your review in Settings, Safety.', keep: false },
  dropped: { line: 'The safety layer set this aside.', keep: true },
  'no-brain': { line: 'It has no Brain yet, so it cannot answer.', keep: true },
  'persona-off': { line: 'It is switched off. Turn it on with the Persona switch above, then send again.', keep: true },
  waking: { line: 'It is still waking up. Your words are still here: send them again in a moment.', keep: true },
  'no-token': { line: 'This window cannot send: Nakama was started by another app.', keep: true },
  'in-flight': { line: 'One sentence at a time: the last one is still on its way.', keep: true },
  'too-long': { line: `That is over ${TALK_MAX_CHARS.toLocaleString('en-US')} characters.`, keep: true },
  empty: { line: 'Type something first.', keep: true },
  failed: { line: 'That did not go through. Your words are still here.', keep: true },
};
export const NO_BRAIN_LINE = 'It needs a Brain before it can answer.';
export const VOICE_MISSING_LINE = 'The mic needs the voice engine: install it in Settings, Voice.';
/** Wake by name listens for the name through the mic, so it switches on only while the mic is on. */
export const WAKE_NEEDS_MIC_LINE = 'Turn the mic on first: Wake by name listens through it.';
/** Said once the persona switch turned it on: the seats check in before the first answer. */
export const PERSONA_ON_LINE = 'It is on. It may take a moment to wake up.';

/** Wake by name can be switched on only while the mic is on; switching it off is always allowed. */
export function wakeLocked(toggles: ToggleStates): boolean {
  return toggles.mic !== true && toggles.wake !== true;
}

interface TalkBoxState {
  text: string;
  line: string | null;
  noBrain: boolean;
  canSend: boolean;
  name: string | null;
  toggles: ToggleStates;
  sending: boolean;
}

const START: TalkBoxState = {
  text: '', line: null, noBrain: false, canSend: true, name: null, sending: false,
  toggles: { persona: null, mic: null, wake: null, voice: null, 'quiet-hours': null },
};

/** The box's behaviour, apart from React: one send in flight, the field's cap, each outcome's line. */
export class TalkBoxModel {
  private state: TalkBoxState = START;
  private readonly listeners = new Set<() => void>();
  /** Set synchronously, so a second Enter in the same tick sees the first. */
  private inFlight = false;

  constructor(private readonly shell: TalkShell, private readonly read: () => Promise<TalkReads>) {}

  get = (): TalkBoxState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private set(patch: Partial<TalkBoxState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  async refresh(): Promise<void> {
    const [reads, can] = await Promise.all([this.read().catch(() => null), this.shell.canSend().catch(() => false)]);
    this.set({ canSend: can, ...(reads ? { toggles: readToggles(reads), noBrain: reads.noBrain, name: reads.name } : {}) });
  }

  /** The field changed: kept up to the cap, refused past it with a line. */
  type(next: string): void {
    if (next.length > TALK_MAX_CHARS) { this.set({ line: OUTCOME_LINES['too-long'].line }); return; }
    this.set({ text: next });
  }

  key(key: string, shift = false): boolean {
    if (key === 'Escape') { void this.shell.close(); return true; }
    if (key === 'Enter' && !shift) {
      // Enter sends and hides the box. A refusal's line waits in the box for the next open.
      const sends = !this.inFlight && this.state.text.trim().length > 0;
      void this.send();
      if (sends) void this.shell.close();
      return true;
    }
    return false;
  }

  async send(): Promise<void> {
    if (this.inFlight) return;
    const sentence = this.state.text.trim();
    if (!sentence) return;
    this.inFlight = true;
    this.set({ sending: true, line: null });
    try {
      const outcome = await this.shell.send(sentence).catch((): SendOutcome => ({ kind: 'failed' }));
      // The reply itself shows on the reply panel beside the companion, not in the box.
      if (outcome.kind === 'reply') { this.set({ text: '' }); return; }
      const shown = OUTCOME_LINES[outcome.kind];
      this.set({
        line: shown.line,
        ...(shown.keep ? {} : { text: '' }),
        ...(outcome.kind === 'no-brain' ? { noBrain: true } : {}),
        ...(outcome.kind === 'no-token' ? { canSend: false } : {}),
        // The daemon says the persona is off: the switch shows it, whatever it read before.
        ...(outcome.kind === 'persona-off' ? { toggles: { ...this.state.toggles, persona: false } } : {}),
      });
    } finally {
      this.inFlight = false;
      this.set({ sending: false });
    }
  }

  async flip(name: TalkToggle, on: boolean): Promise<void> {
    if (name === 'wake' && on && this.state.toggles.mic !== true) { this.set({ line: WAKE_NEEDS_MIC_LINE }); return; }
    const ask = toggleAsk(name, on);
    const outcome = await this.shell.toggle(ask.name, ask.on).catch(() => ({ kind: 'failed' as const }));
    if (outcome.kind === 'done') {
      this.set({ toggles: { ...this.state.toggles, [name]: outcome.on }, ...(name === 'persona' && outcome.on ? { line: PERSONA_ON_LINE } : {}) });
    }
    else if (outcome.kind === 'voice-not-installed') this.set({ line: VOICE_MISSING_LINE });
    else if (outcome.kind === 'no-token') this.set({ canSend: false, line: OUTCOME_LINES['no-token'].line });
    else this.set({ line: `${TOGGLE_LABELS[name]} did not change.` });
  }

  openNakama = (): void => { void this.shell.open('nakama'); };
  fixBrain = (): void => { void this.shell.open('brain-settings'); };
  close = (): void => { void this.shell.close(); };
}

const TOGGLE_ICONS: Readonly<Record<TalkToggle, IconName>> = { persona: 'zap', mic: 'mic', wake: 'bell', voice: 'volume', 'quiet-hours': 'moon' };

/** The box, drawn from a state: the bubble sits at the bottom of the window, just above the companion's head. */
export function TalkBoxView({ state, model }: { state: TalkBoxState; model: TalkBoxModel }) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => { if (model.key(e.key, e.shiftKey)) e.preventDefault(); };
  // The see-through window around the bubble is "outside": a press there hides the box.
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => { if (e.target === e.currentTarget) model.close(); };
  return (
    <div data-talk-box="" className="h-screen flex flex-col justify-end p-2 overflow-hidden" onKeyDown={onKeyDown} onPointerDown={onPointerDown}>
      <TalkBubble>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1" data-talk-toggles="">
          {TALK_TOGGLES.map((t) => {
            const locked = t === 'wake' && wakeLocked(state.toggles);
            return (
              <span key={t} className={t === 'persona' ? 'col-span-2 inline-flex items-center gap-2' : 'inline-flex items-center gap-2'} data-talk-toggle={t} data-on={state.toggles[t] === null ? 'unknown' : String(state.toggles[t])}>
                <Toggle checked={state.toggles[t] === true} label={TOGGLE_LABELS[t]} hint={locked ? WAKE_NEEDS_MIC_LINE : TOGGLE_HINTS[t]} icon={TOGGLE_ICONS[t]} showState={false}
                  disabled={state.toggles[t] === null || !state.canSend || locked} onChange={(on) => void model.flip(t, on)} />
                <span className="text-caption text-ink">{TOGGLE_LABELS[t]}</span>
              </span>
            );
          })}
          <span className="col-span-2"><Btn variant="quiet" onClick={model.openNakama}>Open Nakama</Btn></span>
        </div>
        {state.noBrain && (
          <div data-talk-no-brain="" className="flex flex-wrap items-center gap-2">
            <span className="text-caption text-ink-muted">{NO_BRAIN_LINE}</span>
            <Btn variant="primary" onClick={model.fixBrain}>Choose a Brain</Btn>
          </div>
        )}
        {!state.canSend && <p data-talk-cannot-send="" className="text-caption text-ink-muted">{OUTCOME_LINES['no-token'].line}</p>}
        {state.line && <p role="status" data-talk-line="" className="text-caption text-ink-muted">{state.line}</p>}
        <GrowField label="Say something" placeholder={state.sending ? 'Sending…' : 'Type and press Enter'}
          value={state.text} onChange={(next) => model.type(next)} disabled={!state.canSend} />
      </TalkBubble>
    </div>
  );
}

export function TalkBoxPage({ shell = tauriTalkShell, read = readTalk }: { shell?: TalkShell; read?: () => Promise<TalkReads> }) {
  const [model] = useState(() => new TalkBoxModel(shell, read));
  const state = useSyncExternalStore(model.subscribe, model.get);

  // The window is see-through around the bubble, as the companion's window is.
  useEffect(() => {
    // No scroll bar on the box itself: only the field scrolls.
    const root = document.documentElement.style, page = document.body.style;
    const was = { html: root.background, body: page.background, htmlFlow: root.overflow, bodyFlow: page.overflow };
    root.background = 'transparent';
    page.background = 'transparent';
    root.overflow = 'hidden';
    page.overflow = 'hidden';
    return () => {
      root.background = was.html; page.background = was.body; root.overflow = was.htmlFlow; page.overflow = was.bodyFlow;
    };
  }, []);

  // Read on mount, and afresh each time the shell shows the box again.
  useEffect(() => {
    void model.refresh();
    let off: (() => void) | undefined, gone = false;
    void shell.onOpened(() => { void model.refresh(); }).then((stop) => { if (gone) stop(); else off = stop; }).catch(() => undefined);
    return () => { gone = true; off?.(); };
  }, [model, shell]);

  return <TalkBoxView state={state} model={model} />;
}

export default TalkBoxPage;
