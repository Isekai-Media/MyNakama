/**
 * Rules that give every memory note a domain and tags, with no model: the domain comes from a
 * category the note already carries (the analyst's, or the customer's own fix), then its folder, then
 * plain keywords. Tags come from the platform, the names the companion already knows (its people and
 * games notes), and words that keep coming back in the note. Grouping on the Memories page needs
 * nothing else.
 */
import { tokenize } from './search.js';
import { MEMORY_CATEGORIES, type MemoryCategory } from '@nakama/contracts/memory';
export { MEMORY_CATEGORIES, type MemoryCategory } from '@nakama/contracts/memory';

export const isMemoryCategory = (v: unknown): v is MemoryCategory => (MEMORY_CATEGORIES as readonly unknown[]).includes(v);

/** Keywords for a note outside the folders; the first domain with a hit wins, else topics. */
const KEYWORDS: ReadonlyArray<[MemoryCategory, readonly string[]]> = [
  ['games', ['game', 'games', 'played', 'play', 'playing', 'boss', 'level', 'ranked', 'speedrun', 'quest', 'raid']],
  ['health', ['sleep', 'slept', 'tired', 'headache', 'water', 'stretch', 'doctor', 'ill', 'sick', 'exercise', 'walk']],
  ['work', ['work', 'deadline', 'project', 'study', 'exam', 'office', 'client']],
];
const DEFAULT_CATEGORY: MemoryCategory = 'topics';
const PLATFORMS = ['twitch', 'youtube', 'kick'] as const;
/** A word counts as recurring from this many uses, with at least this many letters. */
const RECURRING_MIN_COUNT = 3;
const RECURRING_MIN_LENGTH = 4;
const MAX_TAGS = 6;
const FIRST_LINE_MAX = 120;
const STOPWORDS = new Set([
  'the', 'and', 'with', 'that', 'this', 'from', 'have', 'there', 'their', 'about', 'again', 'they', 'were', 'what', 'when',
  'your', 'yours', 'into', 'just', 'like', 'will', 'would', 'could', 'should', 'some', 'more', 'very', 'than', 'then', 'them',
  'been', 'also', 'once', 'times', 'twice', 'chatted', 'talked', 'together', 'message', 'messages', 'links', 'people', 'person',
]);

interface CategorizableNote {
  path: string;
  title: string;
  tags: readonly string[];
  body: string;
  category?: unknown;
  /** The note's own `kind:` line (the notebook skill's header): person, game, topic, health, work, day. */
  kind?: unknown;
}

/**
 * The kinds a note may name itself (the notebook skill, `brain/spellbookSkills.ts`: "kind: person"), and the folder
 * names that say the same, each with the list of the Notes tab it files into. A kind is said the way a person would
 * say it (one person, one game, one day), so the singular and the list's own name both count.
 */
export const NOTE_KINDS: Readonly<Record<string, MemoryCategory>> = {
  person: 'people', people: 'people', viewer: 'people', friend: 'people',
  game: 'games', games: 'games',
  topic: 'topics', topics: 'topics', idea: 'topics',
  health: 'health',
  work: 'work', project: 'work', projects: 'work',
  day: 'log', days: 'log', log: 'log', journal: 'log',
};
/** The list a kind (or a folder named like one) files into, or null when it names none. */
export const categoryOfKind = (kind: unknown): MemoryCategory | null =>
  (typeof kind === 'string' ? NOTE_KINDS[kind.trim().toLowerCase()] ?? null : null);

/** The note's domain: its own category line (the customer's fix wins), then the kind it names, then its folder, then
 *  plain keywords, else topics. */
export function categoryOf(note: CategorizableNote): MemoryCategory {
  if (isMemoryCategory(note.category)) return note.category;
  const named = categoryOfKind(note.kind);
  if (named) return named;
  const folder = note.path.includes('/') ? note.path.split('/')[0] : '';
  if (isMemoryCategory(folder)) return folder;
  const folderKind = categoryOfKind(folder);
  if (folderKind) return folderKind;
  const words = new Set([...tokenize(note.title), ...tokenize(note.body), ...note.tags.flatMap(tokenize)]);
  for (const [category, keys] of KEYWORDS) if (keys.some((k) => words.has(k))) return category;
  return DEFAULT_CATEGORY;
}

/** The note's tags by rules: the ones it has, its platform, the known names it mentions, and words
 *  that keep coming back. Lowercase, unique, at most a handful. */
export function ruleTags(note: CategorizableNote, known: { names: readonly string[] }): string[] {
  const out: string[] = [...note.tags.map((t) => t.toLowerCase())];
  const pathParts = note.path.toLowerCase().split('/');
  for (const p of PLATFORMS) if (pathParts.includes(p)) out.push(p);
  const words = tokenize(note.body);
  const present = new Set(words);
  for (const name of known.names) {
    const nameWords = tokenize(name);
    if (nameWords.length && nameWords.every((w) => present.has(w)) && name.toLowerCase() !== note.title.toLowerCase()) out.push(nameWords.join('-'));
  }
  const counts = new Map<string, number>();
  for (const w of words) if (w.length >= RECURRING_MIN_LENGTH && !STOPWORDS.has(w) && !/^\d+$/.test(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  const recurring = [...counts].filter(([, n]) => n >= RECURRING_MIN_COUNT).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([w]) => w);
  out.push(...recurring);
  return [...new Set(out)].filter(Boolean).slice(0, MAX_TAGS);
}

const WIKILINK = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;

/** The first plain line of a note (no heading, no link list), for the map's hover and the list. */
export function firstLine(body: string): string {
  for (const raw of body.split('\n')) {
    const line = raw.trim().replace(/^[-*>]\s+/, '').trim();
    if (!line || raw.trim().startsWith('#') || /^\[\[[^\]]+\]\]$/.test(line)) continue;
    const plain = line.replace(WIKILINK, (_m, target: string) => target.split('/').pop() ?? target).replace(/\*\*/g, '');
    return plain.length > FIRST_LINE_MAX ? `${plain.slice(0, FIRST_LINE_MAX - 1)}…` : plain;
  }
  return '';
}

/** The notes a body links to (`[[people/sam]]` → `people/sam.md`), once each, in order. */
export function noteLinks(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(WIKILINK)) {
    const path = `${m[1]!.trim()}.md`;
    if (!out.includes(path)) out.push(path);
  }
  return out;
}
