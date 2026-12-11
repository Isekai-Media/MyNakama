/**
 * The cleaner every chat line passes through before it is shown or handed to a brain. The daemon and the overlay
 * page run this same code, so what is displayed is what was judged.
 */
/** Hard cap on a single chat message injected into the CLI (chars). Long enough for any real
 *  chat line; short enough that a wall-of-text injection payload is truncated. */
export const MAX_CHARS = 500;
/** Control chars (except we already collapse whitespace) that could smuggle terminal escapes
 *  or fake newlines into the PTY. */
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/g;
/** One Unicode rule covers invisible splitters, including BOM. Accepted cosmetic cost:
 *  ZWJ emoji split apart and FE0F (emoji presentation) is dropped. */
const INVISIBLE_RE = /[\p{Default_Ignorable_Code_Point}\p{Cf}]/gu;
/**
 * The first `max` UTF-16 units of `text`, never ending on half a character: a cut that lands between the two halves
 * of a surrogate pair (an emoji) drops the first half too. A lone surrogate is not text: the conversation paste
 * refuses it and the whole turn fails. Every length cut of outside text uses this, never a bare `slice`.
 */
export function cutWhole(text: string, max: number): string {
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return text.length > max && last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}
const LONE_SURROGATE_RE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
/**
 * `text` without any lone surrogate (half of a pair, left by a cut somewhere or sent broken); whole characters are
 * kept. The backstop behind `cutWhole`: a lone half fails a spoken turn at the paste.
 *
 * ORDER IS THE CONTRACT: this runs BEFORE anything reads the text (it is the first step of `stripInvisible`, so of
 * the sanitizer, the forgery reader and the tripwire). Removing a half joins what it split, so a pass that ran after
 * a check would rebuild a word the check had not seen (a split "[system]" came out whole).
 * Never call it on text already checked.
 */
export function dropLoneSurrogates(text: string): string {
  return text.replace(LONE_SURROGATE_RE, '');
}
export function stripInvisible(text: string): string {
  return dropLoneSurrogates(text ?? '').replace(INVISIBLE_RE, '');
}
/**
 * Outside text as every check reads it: lone halves dropped, compatibility forms folded (NFKC: full-width letters and
 * brackets become plain ones), invisible splitters removed. The sanitizer's first step, and the one any other reader
 * of outside text (a frame's history, cli/providers/turnPrompt) runs before it matches a form.
 */
export function normalizeOutsideText(text: string): string {
  return stripInvisible(dropLoneSurrogates(text ?? '').normalize('NFKC'));
}
export function collapseWhitespace(text: string): string {
  return text.replace(CONTROL_RE, ' ').replace(/\s+/g, ' ').trim();
}
/**
 * Clean one piece of untrusted chat text (message OR display name) before it's injected:
 * strip control/escape chars, collapse whitespace, cap length (`MAX_CHARS`, or the caller's own
 * named `maxChars`), and DEFANG the persona's reply
 * markers if the viewer typed them (so they can't forge a reply/skip block or inject prompt
 * structure). Markers are matched case-insensitively and replaced with a visible placeholder
 * so the model still sees the (harmless) intent.
 */
export function sanitizeChatInput(
  text: string,
  markers?: { open?: string; close?: string; skip?: string },
  options: { name?: boolean; maxChars?: number } = {},
): string {
  // Lone halves go first, before normalization: every check below reads the text as it will be sent.
  let t = normalizeOutsideText(text);
  // A name has no continuation lines: they must never become memory sections.
  if (options.name) t = t.split(/[\r\n\u0085\u2028\u2029]/, 1)[0] ?? '';
  t = collapseWhitespace(t);
  // Defang the response-format markers wherever they appear in viewer text.
  for (const re of markerPatterns(markers)) t = t.replace(re, '[marker]');
  // Shared memory has no persona config; always defang the shipped reply markers too.
  t = t.replace(SHIPPED_MARKER_RE, '[marker]');
  // Keep the words visible, but remove the delimiters that give them authority.
  t = t.replace(/\[(system|assistant|user)\]/gi, '($1)')
    .replace(/\[chat from /gi, '(chat from ')
    // The viewer-memory block's own header (viewers/store.ts): outside text never holds a live one.
    .replace(VIEWER_HEADER_RE, '(viewer)')
    .replace(/\]:/g, '):');
  // Nakama's role brief and a seat's check-in line (brain/bus, brain/spoolUp): outside text never carries either whole.
  t = inertSeatForms(t);
  if (options.name && /^(?:#|---|[\w-]+\s*:)/.test(t)) t = `(name) ${t}`;
  // Chat's cut unless the caller names its own (the mic, in security/layer/contract.ts). Never unlimited.
  const max = Number.isSafeInteger(options.maxChars) && options.maxChars! >= 1 ? options.maxChars! : MAX_CHARS;
  if (t.length > max) t = cutWhole(t, max) + '…';
  return t;
}
/**
 * The shapes of Nakama's own seat messages, in any case and spacing: the opening of a ROLE BRIEF and a seat's
 * check-in line (`READY <seat> v<n>`). Trust in them comes from the channel a seat is told them in, never from the
 * words, so outside text carries only their inert forms. The inert forms do not match again.
 */
export const SEAT_FORMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/role\s+brief\s*\(\s*from\s+nakama/gi, '(role-brief from Nakama'],
  [/\bready\s+(\S{1,40})\s+v(\d{1,4})\b/gi, '(ready) $1 v$2'],
];
function inertSeatForms(text: string): string {
  return SEAT_FORMS.reduce((out, [form, inert]) => out.replace(form, inert), text);
}
/** The shipped reply markers, however they are spaced. */
export const SHIPPED_MARKER_RE = /\u{1f3a4}\s*(?:Reply:|End|Skip:?)/giu;
/** `[viewer]`, in any case and spacing (look-alike brackets are folded by NFKC before this is read). */
export const VIEWER_HEADER_RE = /\[\s*viewer\s*\]/gi;
/** One pattern per persona marker: any case, and any spacing between its characters, so a marker typed with gaps
 *  (`<<  SAY  >>`) is the marker too. */
export function markerPatterns(markers?: { open?: string; close?: string; skip?: string }): RegExp[] {
  const patterns: RegExp[] = [];
  for (const m of [markers?.open, markers?.close, markers?.skip]) {
    const chars = Array.from(stripInvisible((m ?? '').normalize('NFKC')).replace(/\s+/g, ''));
    if (chars.length > 0) patterns.push(new RegExp(chars.map(escapeRegExp).join('\\s*'), 'gi'));
  }
  return patterns;
}
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
