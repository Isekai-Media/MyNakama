/**
 * The General card's view model (the Second brain tab): pure, so the card stays a thin render of it. The locked core
 * is the spellbook as the daemon serves it (its chapters, Movement among them) plus the protocol and the rules; the two
 * About notes are their living text, the frame headings left out; the map is the daemon's own lines.
 */
import { agentLines, type Spellbook } from '@nakama/contracts/spellbook';
import type { AboutNoteView, GeneralView } from '../../api/secondBrain.ts';
import { ABOUT_COMPANION_TITLE, ABOUT_YOU_TITLE } from './secondBrainLabels.ts';

interface CoreChapter { id: string; title: string; overview: string; pages: Array<{ title: string; lines: string[] }> }
export interface AboutView { which: AboutNoteView['which']; title: string; locked: string[]; facts: string[]; text: string; updated: string | null; by: string | null }

/** The spellbook's chapters for the locked core: each page by its title with its exact command lines. */
export function coreChapters(book: Spellbook | null): CoreChapter[] {
  return (book?.chapters ?? []).map((c) => ({ id: c.id, title: c.title, overview: c.overview, pages: c.pages.map((p) => ({ title: p.title, lines: agentLines(p) })) }));
}

/** The lines of a note body that carry facts: no heading, no empty line, no list marker. */
export function facts(body: string): string[] {
  return body.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim() && !/^#{1,6}\s/.test(l.trim())).map((l) => l.replace(/^\s*[-*]\s+/, '').trim());
}

export function aboutViews(g: GeneralView): [AboutView, AboutView] {
  const one = (n: AboutNoteView, title: string, locked: string[]): AboutView => ({ which: n.which, title, locked, facts: facts(n.body), text: n.body, updated: n.updated, by: n.by });
  return [one(g.about.you, ABOUT_YOU_TITLE, []), one(g.about.companion, ABOUT_COMPANION_TITLE, g.about.companion.system)];
}

/** Who wrote an About note last, said plainly. */
export const byLine = (a: Pick<AboutView, 'by' | 'updated'>): string | null => {
  const who = a.by === 'user' ? 'you' : a.by === 'data-scientist' ? 'your companion' : a.by === 'app' ? null : a.by;
  const when = a.updated?.slice(0, 10);
  return who ? `Last changed by ${who}${when ? ` on ${when}` : ''}.` : null;
};
