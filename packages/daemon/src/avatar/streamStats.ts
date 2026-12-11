/**
 * StreamStats — the Data-Scientist role's raw feed (#105 skeleton). A lightweight bus
 * collector that keeps a rolling window of chat + alert activity IN MEMORY (bounded),
 * off the hot path: subscribing costs one array push per event, nothing more.
 *
 * The hourly digest that snapshotted this window is retired: the session digest (`memory/secondBrain/jobs.ts`)
 * reads the record instead. This window still feeds the turn context's recent chat, and
 * `checkSummary` still checks every digest before it is saved as a summary row.
 */
import { mkdir, readdir, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import matter from 'gray-matter';
import { atomicWriteFile } from '../core/atomicWrite.js';
import { dateName, isInside } from '../memory/knowledge/paths.js';
import { markdownSafe } from '../memory/knowledge/markdownSafe.js';
import { cutWhole, sanitizeChatInput } from '../stream/chat/promptGuard.js';
import type { EventBus } from '../core/eventBus.js';
import type { ChatEvent } from '../stream/chat/types.js';

interface StatEvent {
  ts: number;
  kind: 'chat' | 'alert';
  user?: string;
  text?: string;
  alertKind?: string;
  chat?: Pick<ChatEvent, 'id' | 'platform' | 'userId'>;
}

const MAX_EVENTS = 5_000; // bounded — a hype train can't grow memory unbounded
const KEEP_MS = 2 * 60 * 60 * 1000; // keep ~2h so an hourly window is always covered

interface StreamWindowDigest {
  windowMinutes: number;
  chats: number;
  uniqueChatters: number;
  topChatters: Array<{ user: string; count: number }>;
  msgsPerMin: number;
  alertsByKind: Record<string, number>;
  /** A bounded sample of recent messages for topic extraction (newest last). */
  sample: Array<{ user: string; text: string }>;
}

export class StreamStats {
  private events: StatEvent[] = [];
  /** The ids of the chat lines the layer allowed (newest last, bounded): a restore may bring back only these. */
  private admitted = new Set<string>();

  /**
   * Chat lines come ONLY through `addAllowedChat` (door 8): the dispatcher's `onAllowedLine`, for a line its
   * line-level decide allowed. The bus feeds alerts and the hide/restore of lines already admitted, never a
   * raw `chat.message`, so a blocked, dropped, held, bot or test line never reaches the context or the digest.
   */
  constructor(bus: EventBus) {
    bus.subscribe((e) => {
      if (e.type === 'chat.hidden') {
        const ids = new Set(e.ids);
        this.events = this.events.filter(row => !row.chat || (!ids.has(row.chat.id)
          && !(e.user && row.chat.platform === e.user.platform && row.chat.userId === e.user.userId)));
      } else if (e.type === 'chat.restored') {
        const existing = new Set(this.events.flatMap(row => row.chat ? [row.chat.id] : []));
        const cutoff = Date.now() - KEEP_MS;
        for (const chat of e.chats) {
          if (!this.admitted.has(chat.id) || existing.has(chat.id) || chat.ts < cutoff) continue;
          existing.add(chat.id);
          this.events.push({ ts: chat.ts, kind: 'chat', user: chat.displayName || chat.username,
            text: chat.message, chat: { id: chat.id, platform: chat.platform, ...(chat.userId ? { userId: chat.userId } : {}) } });
        }
        this.events.sort((a, b) => a.ts - b.ts);
        if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
      } else if (e.type === 'alert') {
        this.push({ ts: Date.now(), kind: 'alert', user: e.user, alertKind: e.kind });
      }
    });
  }

  /** One chat line the security layer allowed. The only way a chat line enters the window. */
  addAllowedChat(chat: ChatEvent): void {
    this.admitted.add(chat.id);
    if (this.admitted.size > MAX_EVENTS) this.admitted.delete(this.admitted.values().next().value!);
    this.push({
      ts: Date.now(),
      kind: 'chat',
      user: chat.displayName || chat.username,
      text: chat.message,
      chat: { id: chat.id, platform: chat.platform, ...(chat.userId ? { userId: chat.userId } : {}) },
    });
  }

  private push(ev: StatEvent): void {
    this.events.push(ev);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }

  /** Drop events older than the keep horizon (called on snapshot — no timer needed). */
  private prune(now: number): void {
    const cutoff = now - KEEP_MS;
    let i = 0;
    while (i < this.events.length && this.events[i]!.ts < cutoff) i++;
    if (i > 0) this.events.splice(0, i);
  }

  /**
   * The chat lines of the last `windowMs`, oldest first, with their ids and times: the one chat source of a turn's
   * recent-context block (avatar/turnContext.ts) and of `ask_chat`. Only lines the layer allowed; a hidden one is gone.
   */
  recentChat(windowMs: number, now = Date.now()): Array<{ id: string; user: string; text: string; at: number }> {
    this.prune(now);
    const cutoff = now - windowMs;
    return this.events.filter((e) => e.kind === 'chat' && e.ts >= cutoff && e.chat)
      .map((e) => ({ id: e.chat!.id, user: e.user ?? '?', text: e.text ?? '', at: e.ts }));
  }

  /** Digest of the last `windowMs` — the raw material for the data CLI's summary. */
  snapshot(windowMs: number, now = Date.now()): StreamWindowDigest {
    this.prune(now);
    const cutoff = now - windowMs;
    const win = this.events.filter((e) => e.ts >= cutoff);
    const chats = win.filter((e) => e.kind === 'chat');
    const byUser = new Map<string, number>();
    for (const c of chats) {
      const u = c.user ?? '?';
      byUser.set(u, (byUser.get(u) ?? 0) + 1);
    }
    const alertsByKind: Record<string, number> = {};
    for (const a of win) {
      if (a.kind === 'alert' && a.alertKind) alertsByKind[a.alertKind] = (alertsByKind[a.alertKind] ?? 0) + 1;
    }
    const minutes = Math.max(1, windowMs / 60_000);
    return {
      windowMinutes: Math.round(minutes),
      chats: chats.length,
      uniqueChatters: byUser.size,
      topChatters: [...byUser.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([user, count]) => ({ user, count })),
      msgsPerMin: Math.round((chats.length / minutes) * 10) / 10,
      alertsByKind,
      sample: chats.slice(-40).map((c) => ({ user: c.user ?? '?', text: cutWhole(c.text ?? '', 140) })),
    };
  }
}

/** The legacy rolling artifact (before the knowledge root): still read when no dated note exists yet. */
const LEGACY_SUMMARY_FILE = 'SUMMARY.md';
const DATED_NOTE = /^\d{4}-\d{2}-\d{2}\.md$/;

/** The knowledge root's folder for stream notes; any other folder is the app-private legacy one. */
const STREAMS_FOLDER = 'streams';

/**
 * Persist the data CLI's summary: under the knowledge root, `streams/<YYYY-MM-DD>.md` (the Nakama Knowledge Root
 * contract), each digest of the day replacing the day's body, the folder checked on its REAL path (a link never leads
 * out of the folder it sits in). In the app-private legacy folder (`<dataDir>/stream`, before the root is wired) the
 * rolling `SUMMARY.md` as before, so a reader of that file keeps working.
 */
export async function writeStreamSummary(streamDir: string, text: string, at = new Date()): Promise<void> {
  // The data CLI's reply summarises viewers' chat: outside text, made Markdown-safe before it is written.
  text = markdownSafe(text);
  await mkdir(streamDir, { recursive: true });
  if (basename(streamDir) !== STREAMS_FOLDER) {
    await atomicWriteFile(join(streamDir, LEGACY_SUMMARY_FILE), `# Stream Summary (rolling)\n\n_Last updated: ${at.toISOString()}_\n\n${text.trim()}\n`);
    return;
  }
  const parent = await realpath(dirname(streamDir));
  const real = await realpath(streamDir);
  if (!isInside(parent, real) || basename(real) !== basename(streamDir)) throw new Error(`stream summary folder is a link: ${streamDir}`);
  const day = dateName(at);
  const body = `# Stream Summary (rolling)\n\n_Last updated: ${at.toISOString()}_\n\n${text.trim()}\n`;
  await atomicWriteFile(join(streamDir, `${day}.md`), matter.stringify(body, { type: 'stream', date: day, updated: at.toISOString(), source: 'data-cli' }));
}

/** The latest summary's text (frontmatter removed): today's or the newest dated note, else the legacy file. Throws when none. */
export async function readStreamSummary(streamDir: string): Promise<string> {
  const dated = (await readdir(streamDir).catch(() => [] as string[])).filter((f) => DATED_NOTE.test(f)).sort();
  const latest = dated.at(-1);
  if (latest) return matter(await readFile(join(streamDir, latest), 'utf-8')).content.replace(/^\n+/, '');
  return readFile(join(streamDir, LEGACY_SUMMARY_FILE), 'utf-8');
}

/** A saved summary is at most this long, and at most this many lines. */
export const SUMMARY_MAX_CHARS = 2_000;
export const SUMMARY_MAX_LINES = 40;

type Markers = { open?: string; close?: string; skip?: string };

/**
 * Check the data CLI's summary before the daemon saves it. It is a model's words made from
 * viewers' chat, so it is outside text: every line goes through the chat sanitizer with the persona's markers
 * (control and invisible characters out, the reply markers defanged), and the whole is bounded. Null when nothing
 * is left. This does not make it trusted: its reader still fences it. `maxChars` bounds it tighter (the session
 * digest's `DIGEST_MAX_CHARS`); it never goes past `SUMMARY_MAX_CHARS`.
 */
export function checkSummary(reply: unknown, markers?: Markers, maxChars: number = SUMMARY_MAX_CHARS): string | null {
  if (typeof reply !== 'string') return null;
  const lines = reply.split(/\r?\n/).map((line) => sanitizeChatInput(line, markers).trim()).filter(Boolean).slice(0, SUMMARY_MAX_LINES);
  return cutWhole(lines.join('\n'), Math.min(maxChars, SUMMARY_MAX_CHARS)).trim() || null;
}
