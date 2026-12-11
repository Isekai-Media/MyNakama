/**
 * A per-turn seat's window (CLI windows live, part 2, ruling b2): a turn brain (Codex, Grok) runs one
 * process per turn with no screen of its own, so Nakama draws each turn's own events as they stream, in the
 * conversation mic's family: Codex's header card, its `›` prompt and `•` answer markers, dim thinking. It is
 * Nakama's drawing of the CLI's events, never the CLI's TUI. Pure: every function returns the ANSI to write.
 *
 * Two laws hold for everything drawn. Untrusted text stays data: every escape and control sequence is taken out
 * (`inert`) before the renderer adds its own colours. No user name on the window: anything that holds a private
 * shape (a path, an email; security/replyShape) is not drawn at all, and the header has no directory line.
 */
import { privateShape } from '../security/replyShape.js';

const SGR = (code: string) => (text: string): string => `\x1b[${code}m${text}\x1b[0m`;
const dim = SGR('2');
const bold = SGR('1');
const italicDim = SGR('2;3');
const cyan = SGR('36');
const red = SGR('31');

/** CSI (7-bit and C1), OSC, DCS/SOS/PM/APC strings, then any other ESC pair; a lone ESC at the end goes too. */
const ESCAPE = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]?|(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)?|(?:\x1b[PX^_]|[\x90\x98\x9e\x9f])[^\x1b\x9c]*(?:\x1b\\|\x9c)?|\x1b[\s\S]?/g;
/** Every C0 control but tab and line feed, DEL, and every C1 control. */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** `text` as data: line breaks folded to `\n`, every escape and control sequence removed. */
export function inert(text: string): string {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(ESCAPE, '').replace(CONTROL, '');
}

/** The inert text, or a plain stand-in when it holds a private shape: such text is never drawn. */
function shown(text: string): string {
  const clean = inert(text);
  const kind = privateShape(clean);
  return kind ? `(not drawn: it holds a private shape, ${kind.replace('_', ' ')})` : clean;
}

/** One block under its marker, every following line indented under the first. */
function block(marker: string, text: string, paint: (s: string) => string = (s) => s): string {
  const lines = shown(text).trim().split('\n');
  return `\n${marker} ${lines.map((line, i) => paint(i ? `  ${line}` : line)).join('\n')}\n`;
}

/** What the header card names. Nothing here is a path: the card has no directory line by design. */
interface TurnViewHeader {
  /** The adapter id (`codex`, `grok`). */
  cli: string;
  /** The adapter's plain name ("Codex"). */
  label: string;
  version: string | null;
  /** null: the CLI's own default. */
  model: string | null;
  effort: string | null;
  /** The transport's isolation line (the provider's own fixed words). */
  isolation: string;
}

const CARD_MIN = 44;
const CARD_MAX = 72;
const TITLES: Readonly<Record<string, string>> = { codex: 'OpenAI Codex' };

/** The session card, shaped like Codex's own: `>_ OpenAI Codex (vX)`, the model and effort, how the turns run. */
export function drawHeader(h: TurnViewHeader): string {
  const field = (value: string | null, fallback: string): string => (value ? shown(value).replace(/\n/g, ' ') : fallback);
  // The CLI's version line ("codex-cli 0.167.0"): its version number only, or nothing when it names none.
  const number = /\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?/.exec(field(h.version, ''))?.[0];
  const version = number ? ` (v${number})` : '';
  const rows: Array<[string, (s: string) => string]> = [
    [`>_ ${TITLES[h.cli] ?? field(h.label, h.cli)}${version}`, (s) => s.replace(/^(>_ )([^(]*)(.*)$/, (_m, a, b, c) => dim(a) + bold(b) + dim(c))],
    ['', (s) => s],
    [`model:     ${field(h.model, 'default')} ${field(h.effort, '')}`.trimEnd(), (s) => s.replace(/^(model:)/, dim('$1'))],
    ['session:   one per turn, a fresh process each', (s) => s.replace(/^(session:)(.*)$/, (_m, a, b) => dim(a) + dim(b))],
  ];
  const width = Math.min(CARD_MAX, Math.max(CARD_MIN, ...rows.map(([text]) => [...text].length)));
  const fit = (text: string): string => {
    const chars = [...text];
    return chars.length > width ? chars.slice(0, width - 1).join('') + '…' : text + ' '.repeat(width - chars.length);
  };
  const border = (l: string, r: string) => dim(`${l}${'─'.repeat(width + 2)}${r}`);
  const body = rows.map(([text, paint]) => `${dim('│')} ${paint(fit(text))} ${dim('│')}`);
  return `${border('╭', '╮')}\n${body.join('\n')}\n${border('╰', '╯')}\n${dim(shown(h.isolation))}\n`;
}

/** A turn's opening rule, naming the session the CLI opened for it. */
function drawSession(id: string): string {
  return `\n${dim(`── session ${shown(id).replace(/\n/g, ' ')} ──`)}\n`;
}

/** What the seat was sent this turn. */
export function drawInput(text: string): string {
  return block(bold(cyan('›')), text);
}

/** What the seat thought, where the CLI shows it: Markdown bold marks dropped, the rest dim italic. */
export function drawReasoning(text: string): string {
  return block(dim('•'), String(text ?? '').replace(/\*\*/g, ''), italicDim);
}

/** The released answer: only an answer the turn's record vouched for is ever drawn. */
export function drawAnswer(text: string): string {
  return block('•', text);
}

/** Nakama's own word on a turn that ended without an answer (a stop, a failure). */
export function drawNotice(text: string): string {
  return block(red('■'), text);
}

interface StreamEvent {
  type?: string; subtype?: string; thread_id?: unknown; session_id?: unknown;
  item?: { type?: string; text?: unknown };
  message?: { content?: Array<{ type?: string; text?: unknown; thinking?: unknown }> };
}
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);

/**
 * One streamed event, drawn; null when it is not drawn. The answer is never drawn from the stream: it may still be
 * held by the turn's record, so only the released answer (`drawAnswer`) reaches the window.
 */
export function drawTurnEvent(cli: string, raw: Record<string, unknown>): string | null {
  const event = raw as StreamEvent;
  if (cli === 'codex') {
    if (event.type === 'thread.started') { const id = str(event.thread_id); return id ? drawSession(id) : null; }
    if (event.type === 'item.completed' && event.item?.type === 'reasoning') { const text = str(event.item.text); return text ? drawReasoning(text) : null; }
    return null;
  }
  if (cli === 'grok') {
    if (event.type === 'system' && event.subtype === 'init') { const id = str(event.session_id); return id ? drawSession(id) : null; }
    if (event.type === 'assistant') {
      const thought = (event.message?.content ?? []).filter((b) => b.type === 'thinking').map((b) => str(b.thinking) ?? str(b.text)).filter((t): t is string => !!t);
      return thought.length ? drawReasoning(thought.join('\n')) : null;
    }
  }
  return null;
}
