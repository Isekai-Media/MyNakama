/**
 * Outside text written into a note body is DATA to the streamer's notes app (finding F-SEC-6; the knowledge root makes
 * every note a file Obsidian opens, where community plugins run code). ONE sanitizer that every writer under the root
 * passes outside text through (viewer lines and names, analyst lines, model facts and summaries, the stream summary,
 * events). Each rule neutralises a live Markdown form and keeps the words readable; nothing is deleted but control
 * characters. The daemon's own wikilinks never go through here: they are built from path Names (memory/knowledge/paths.ts).
 */

/** Line breaks would let a stored line open a frontmatter block, a heading or a list. */
const LINE_BREAK = /\r\n|\r|\n/g;
/** Control characters (tab, newline and carriage return excepted; line breaks are handled above). */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
/** A backtick opens inline code (Dataview runs `= …` and `$= …` inside it) or, three in a row, a fenced block. */
const BACKTICK = /`/g;
const BACKTICK_SAFE = "'";
/** Double brackets make a wikilink, and `![[…]]` an embed that pulls another file into view. */
const DOUBLE_OPEN = /\[\[/g;
const DOUBLE_CLOSE = /\]\]/g;
/** Angle brackets make HTML tags (iframe, script) and Templater's `<% … %>`; entities show the same characters as text. */
const LESS_THAN = /</g;
const GREATER_THAN = />/g;
/** Dataview's inline JavaScript marker, and its API object. */
const DATAVIEW_JS = /\$=/g;
const DATAVIEW_API = /\bdv\./g;

/** Repeat a replacement until it no longer changes the text (`[[[[x]]]]` needs more than one pass). */
function settle(text: string, pattern: RegExp, replacement: string): string {
  let out = text;
  for (let prev = ''; prev !== out; ) {
    prev = out;
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** The text, safe to write into a note body: every live Markdown form neutralised, the words kept. */
export function markdownSafe(text: string): string {
  let out = text.replace(LINE_BREAK, ' ').replace(CONTROL, ' ');
  out = out.replace(BACKTICK, BACKTICK_SAFE);
  out = settle(out, DOUBLE_OPEN, '[');
  out = settle(out, DOUBLE_CLOSE, ']');
  out = out.replace(LESS_THAN, '&lt;').replace(GREATER_THAN, '&gt;');
  out = out.replace(DATAVIEW_JS, '$ =').replace(DATAVIEW_API, 'dv .');
  return out;
}
