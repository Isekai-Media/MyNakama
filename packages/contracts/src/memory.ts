/**
 * The companion's memory as pages read it: notes, the note graph, search hits, the record of what was said, and
 * where the knowledge folder lives.
 */
export type ChangeMode = 'move' | 'copy' | 'fresh';

export interface KnowledgeStatus {
  /** The root the session writes to. */
  root: string;
  /** The stored setting (null = the default). */
  configured: string | null;
  isDefault: boolean;
  /** Whether the CONFIGURED root (or the default, when none is set) validated this session. */
  valid: boolean;
  code?: RootRefusal;
  reason?: string;
  flags: RootFlag[];
  /** The session writes somewhere other than the configured root (it was refused). */
  fallback: boolean;
}

export type RootFlag = 'removable' | 'cloud';
export type RootRefusal = 'not_absolute' | 'network' | 'missing' | 'not_a_folder' | 'system_folder' | 'app_folder' | 'owned_elsewhere' | 'not_empty' | 'not_writable';

export const MEMORY_CATEGORIES = ['people', 'games', 'topics', 'health', 'work', 'log'] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export interface GraphNode {
  path: string;
  title: string;
  category: MemoryCategory;
  firstLine: string;
  updated: string | null;
}
export interface GraphEdge {
  from: string;
  to: string;
  kind: 'link' | 'tag';
}

export interface SearchHit {
  path: string;
  title: string;
  score: number;
  snippet: string;
}

export interface MemoryNote {
  /** Relative to the memory folder, forward slashes: `people/sam.md`. */
  path: string;
  title: string;
  tags: string[];
  updated: string | null;
  created: string | null;
  /** The note's domain: its own category line, else its folder, else plain keywords (categorize.ts). */
  category: MemoryCategory;
  /** The notes its wikilinks point to (the map's edges). */
  links: string[];
  /** Its first plain line (the map's hover, the list). */
  firstLine: string;
  body: string;
}
export type MemoryNoteMeta = Omit<MemoryNote, 'body'>;

export type RecordLineKind = 'mic' | 'chat' | 'mention' | 'event' | 'reply';
export interface RecordLine {
  id: number;
  /** The stream's own number; null when it was said outside any stream. */
  session: number | null;
  sessionStartedAt: number | null;
  ts: number;
  kind: RecordLineKind;
  /** Who said it: a viewer's name, the streamer, the persona, an event's user. Empty on a hidden line without the opt-in. */
  who: string;
  platform: string | null;
  /** The viewer's own number, when the line is a viewer's. */
  viewer: number | null;
  test: boolean;
  hidden: boolean;
  /** The words. Empty on a hidden line without the opt-in. */
  text: string;
  /** A mic line only: false for a `heard` row (saved, never sent to the companion), so the timeline shows
   *  "heard, not sent". Absent on every other line. */
  sent?: boolean;
}

/**
 * THE "HEARD AFTER A WAKE WORD" READ (design "Nakama wake word — design" §G; the daemon builds it, the
 * "Mic and speakers" panel shows it read only). For each recent `heard` row that holds a wake word, the word right
 * after it, lowercased, and how many times it was heard. It shows how the mic writes the companion's name, so the
 * streamer can type the spellings he heard into "heard as". It adds nothing by itself.
 */
export const HEARD_AFTER_WAKE_ROUTE = '/api/record/heard-after-wake';
/** How many of the newest heard rows the read looks at, and the most words it returns. */
export const HEARD_AFTER_WAKE_ROWS_MAX = 500;
export const HEARD_AFTER_WAKE_WORDS_MAX = 30;
/** One word heard after a wake word: how many times, and the newest time (epoch ms). */
export interface HeardAfterWakeWord { word: string; count: number; lastAt: number }
export interface HeardAfterWake {
  v: 1;
  /** The heard rows read (at most `HEARD_AFTER_WAKE_ROWS_MAX`). */
  rows: number;
  /** Most heard first, then by word; at most `HEARD_AFTER_WAKE_WORDS_MAX`. */
  words: HeardAfterWakeWord[];
}

export interface MemoryDbStatus {
  path: string;
  /** `read-only`: the file is from a newer Nakama, and nothing is written to it. */
  state: 'ok' | 'read-only';
  /** One plain sentence when something happened at open (a newer file, a file set aside). */
  notice?: string;
  /** Lines waiting for a locked file. */
  waiting: number;
  /** Writes that failed for a reason other than a lock. */
  failed: number;
  /** Waiting lines dropped because the queue was full. */
  dropped: number;
  /** Writes not made because the file is read only. */
  skipped: number;
  /** True when the integrity check ran at open (the last close was not clean). */
  checked: boolean;
  /** What that check found. Absent when it did not run. */
  check?: 'ok' | 'damaged';
  /** Mentions, replies and hides that named their chat line by a bare id (no platform): each is linked only when
   *  exactly one saved line has that id, and is otherwise left unlinked. */
  bareIdLookups: number;
  /** Where a corrupt file was moved to. */
  setAside?: string;
}

export interface RecordSession { id: number; startedAt: number; endedAt: number | null; source: string; platforms: string[]; title: string | null; game: string | null }
/**
 * A viewer's role in Nakama: set by the streamer's
 * own hand in the panel, kept on the viewer's row in the record, never read from a platform's badge and never changed
 * by chat or a model. A moderator's link line earns no strike and no spoken no; it is still never read by any CLI.
 */
export const VIEWER_ROLES = ['viewer', 'moderator'] as const;
export type ViewerRole = (typeof VIEWER_ROLES)[number];
/** The one route that sets a viewer's role: `PUT` with `{ role }`, answered with `ViewerRoleAnswer`. Panel only. */
export const VIEWER_ROLE_ROUTE = '/api/record/viewers/:id/role';
export const viewerRolePath = (id: number): string => VIEWER_ROLE_ROUTE.replace(':id', String(id));
export interface ViewerRoleAnswer { id: number; role: ViewerRole }
export interface RecordViewer {
  id: number; platform: string; username: string; displayName: string; firstSeen: number; lastSeen: number; lineCount: number; sessionCount: number;
  /** The stored role (only the streamer sets it). */
  role: ViewerRole;
  /** The kept count of refused links (a number only; nothing acts on it). */
  linkStrikes: number;
}
/** The Viewers list's page: what the route returns
 *  when no `limit` is asked, and what the Memory page asks for. */
export const RECORD_VIEWERS_PAGE = 50;
export interface RecordPage<T> { rows: T[]; /** True when the page is full: ask again from its last row. */ more: boolean }
export type RecordStatus =
  | { on: false }
  | {
    on: true; path: string; bytes: number;
    /** Rows are never deleted, so this is the newest row's id. */
    rows: number;
    /** The time of the newest saved line; null when there is none. */
    lastSavedAt: number | null;
    waiting: number; failed: number; dropped: number; state: MemoryDbStatus['state']; notice?: string;
    /** Settings' part (absent when the daemon was built without it): the switch, where the file is, and the private folder. */
    saving?: boolean; location?: 'folder' | 'private'; cloud?: boolean; privatePath?: string;
  };
