/**
 * THE SPELLBOOK: one companion's book of commands, as the brain (the voice CLI) and the app's read-only view both read
 * it. It is the Grimoire v2 data shape (chapters, pages, a paragraph or a
 * "• bullet" per text line, `backticks` round a name, an optional `agent` box per page), so a Grimoire book can show it
 * as it is.
 *
 * SERVED, NEVER STORED: the daemon builds it on demand (`daemon/src/brain/spellbook.ts`) from the selected companion's
 * installed manifest and Nakama's real control surface (the skill book, `./skillBook.ts`), and serves it at
 * `SPELLBOOK_ROUTE`. No copy is kept on disk, so it cannot drift from the code.
 *
 * `agent` holds the EXACT command lines the brain may send for that page, one per line (`SPELLBOOK_AGENT_SEPARATOR`),
 * each one a skill line (`SKILL <row>` or `SKILL <row> <argument>`). A word in capitals in an argument stands for a
 * name or for a few words of the brain's own, as the skill book's table writes it. A page with nothing to ask for
 * (an alert, a rule) has no `agent`.
 *
 * Frozen on 2026-11-19: a field is added, never renamed or removed.
 */

import type { ConnectorId } from './connectorHealth.js';

/** The version of this shape. */
export const SPELLBOOK_V = 1;

/** The route that serves the selected companion's Spellbook (GET; 404 when no companion is installed). */
export const SPELLBOOK_ROUTE = '/api/spellbook';

/** Between two command lines of one page's `agent`. */
export const SPELLBOOK_AGENT_SEPARATOR = '\n';

/** The chapters, in the order the book shows them. Movement's flying page is there only for a companion that flies. */
export const SPELLBOOK_CHAPTERS = [
  { id: 'movement', title: 'Movement', icon: 'wing' },
  { id: 'dances', title: 'Dances and alerts', icon: 'spark' },
  { id: 'routines', title: 'Routines', icon: 'scroll' },
  { id: 'talking', title: 'Talking', icon: 'speech' },
  { id: 'app', title: 'The app', icon: 'gear' },
] as const;
export type SpellbookChapterId = (typeof SPELLBOOK_CHAPTERS)[number]['id'];

export interface SpellbookPage {
  title: string;
  /** Paragraphs, or "• " bullets; a name may sit in `backticks`. */
  text: string[];
  /** The exact command lines for this page, joined by `SPELLBOOK_AGENT_SEPARATOR`; absent when there is none. */
  agent?: string;
  /**
   * Set while the page's connector is not connected (`./connectorHealth.ts`): the page offers no `agent`, its first text
   * line says why, and `agent` here keeps the lines it offers once the connector is up.
   */
  locked?: { connector: ConnectorId; why: string; agent?: string };
}

export interface SpellbookChapter {
  id: SpellbookChapterId;
  title: string;
  icon?: string;
  overview: string;
  pages: SpellbookPage[];
}

export interface Spellbook {
  v: typeof SPELLBOOK_V;
  /** Whose book it is: the installed companion's id and name, from its manifest. */
  companion: { id: string; name: string };
  title: string;
  subtitle?: string;
  chapters: SpellbookChapter[];
}

/** One page's command lines, in order (none for a page with no `agent`). */
export function agentLines(page: Pick<SpellbookPage, 'agent'>): string[] {
  return page.agent ? page.agent.split(SPELLBOOK_AGENT_SEPARATOR).filter(Boolean) : [];
}
