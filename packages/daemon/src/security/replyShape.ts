/**
 * The reply shape check (no user name on stream, part B). What a CLI tells its model about the machine (its
 * working folder, its scratch folder, the signed-in account's email) carries the user's name; a reply that repeats
 * any of it is held before it is spoken or posted. The check reads SHAPES, never names, so the streamer's public
 * name stays sayable (there is no word filter): an absolute path (a drive, a UNC share, a home-style path)
 * or an email address. A web link, a time and a ratio pass. Pure: the caller decides what holding means.
 */
import { normalizeOutsideText } from '@nakama/contracts/chatText';

export type ReplyShapeKind = 'drive_path' | 'unc_path' | 'home_path' | 'file_url' | 'email';

/**
 * A web link is never a machine path; it is taken out before the shapes are read (a `file:` URL is not). Only the
 * link's own destination goes: it ends at white space, a quote, a Markdown or code delimiter (`(`, `)`, `[`, `]`, a
 * backtick), a comma or a backslash, so the text right beside it is still read.
 */
const WEB_LINK = /\b(?:https?|wss?):\/\/[^\s<>"'`()[\]\\,]+/gi;

/** Each shape, in the order a hold names it. */
const SHAPES: ReadonlyArray<readonly [ReplyShapeKind, RegExp]> = [
  // `\\server\share`, and `//server/share` with a host and a segment (a bare `//` aside is not one; a web link's
  // own `//` is gone already, and a `file://` one is read below).
  ['unc_path', /\\\\[^\s\\/]+[\\/]|(?<![\w:/])\/\/[^\s\\/]+\/[^\s\\/]+/],
  // `C:\`, `c:/`: one letter that ends no word, a colon, a slash. A time (10:30) and a ratio (16:9) have no letter.
  ['drive_path', /(?<![A-Za-z0-9])[A-Za-z]:[\\/]/],
  // `~/`, `~\`, `/Users/`, `/home/`, and `%USERPROFILE%`, `%HOMEPATH%`, `$HOME`, `${HOME}` before a slash. A relative
  // segment (`src/home/`) is not one: a word of two letters or more stands right before it. `/mnt/c/Users/` is.
  ['home_path', /(?<![\w~])~[\\/]|(?<![A-Za-z0-9_.-]{2})\/(?:Users|home)\/|%(?:USERPROFILE|HOMEPATH)%[\\/]|\$(?:HOME|\{HOME\})[\\/]/i],
  // `file://host/…` or `file:///…`: a file URL to a drive is named by its drive above.
  ['file_url', /\bfile:\/\/\S/i],
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/],
];

/** The first private shape in `text`, or null. Full-width forms and invisible characters are folded first. */
export function privateShape(text: string): ReplyShapeKind | null {
  const plain = normalizeOutsideText(text ?? '').replace(WEB_LINK, ' ');
  for (const [kind, shape] of SHAPES) if (shape.test(plain)) return kind;
  return null;
}

/**
 * One turn's watch. A streamed turn is spoken phrase by phrase, so each phrase is checked against the turn's
 * RUNNING text (every phrase so far), read both as spoken (joined by a space) and as written (joined by nothing):
 * a shape split across two phrases is caught on the second. Once a turn is held it stays held: no later phrase
 * passes, and every block it delivers is held too. `reset` starts the next turn and is called only at a turn boundary.
 */
export class ReplyShapeWatch {
  private phrases: string[] = [];
  private _held: ReplyShapeKind | undefined;
  get held(): ReplyShapeKind | undefined { return this._held; }

  /** A phrase about to be spoken: null lets it through; a kind holds it and the rest of the turn. */
  phrase(phrase: string): ReplyShapeKind | null {
    if (this._held) return this._held;
    this.phrases.push(phrase);
    this._held = privateShape(this.phrases.join(' ')) ?? privateShape(this.phrases.join('')) ?? undefined;
    return this._held ?? null;
  }

  /** A whole reply of the turn: held when the turn already was, or when the reply itself holds a shape, which then
   *  holds every later block of the same turn too. */
  reply(text: string): ReplyShapeKind | null {
    this._held ??= privateShape(text) ?? undefined;
    return this._held ?? null;
  }

  reset(): void {
    this.phrases = [];
    this._held = undefined;
  }
}
