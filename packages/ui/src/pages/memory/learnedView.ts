/**
 * "What I learned" as the panel shows it (the learning loop): pure, so the card stays a thin view. Today's passes
 * first; each pass as one headline, the Data Scientist's lines, and the notes it changed.
 */
import type { LearnedItem, LearnedPass, LearnedView } from '@nakama/contracts/secondBrain';

const START_WORDS: Record<LearnedPass['start'], string> = { spoken: 'you asked out loud', button: 'the button', 'wind-down': 'the companion was turned off',
  // The Data seat's own tidy passes (the tidy skill): no ask, listed here afterwards.
  pass: 'the ten-minute tidy', 'session-end': 'the end of the stream', weekly: 'the weekly review' };
const OP_WORDS: Partial<Record<LearnedItem['op'], string>> = { write: 'wrote', append: 'added to', move: 'moved', delete: 'deleted', folder: 'made the folder' };

/** A local date as `YYYY-MM-DD`. */
const dayOf = (ms: number): string => { const d = new Date(ms); const two = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

interface PassView { key: string; headline: string; says: string[]; items: Array<LearnedItem & { words: string }>; notFiled: string[]; today: boolean }

/** 2026-11-29: a refused op is never silent. "One thing was not filed, and why." */
const COUNT_WORDS = ['No thing', 'One thing', 'Two things', 'Three things'];
function notFiledWords(list: NonNullable<LearnedPass['notFiled']>): string[] {
  if (!list.length) return [];
  const head = `${COUNT_WORDS[list.length] ?? `${list.length} things`} ${list.length === 1 ? 'was' : 'were'} not filed, and why:`;
  return [head, ...list.map((n) => `${OP_WORDS[n.op as LearnedItem['op']] ?? n.op}${n.path ? ` ${n.path}` : ''}: ${n.why}`)];
}

export function passViews(view: LearnedView | null, now = Date.now()): PassView[] {
  if (!view) return [];
  const today = dayOf(now);
  return view.passes.map((p: LearnedPass) => {
    const time = new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const when = dayOf(p.at) === today ? `Today ${time}` : `${dayOf(p.at)} ${time}`;
    const rows = `${p.rows} ${p.rows === 1 ? 'line' : 'lines'} read, ${p.mic} in your own voice`;
    return {
      key: `${p.at}`, today: dayOf(p.at) === today,
      headline: `${when}: ${rows} (started by ${START_WORDS[p.start] ?? p.start})${p.more ? '. More is left for the next pass.' : ''}`,
      says: p.says,
      items: p.items.map((i) => ({ ...i, words: `${OP_WORDS[i.op] ?? i.op} ${i.path}${i.from === 'mic' ? ', from your voice' : ''}` })),
      notFiled: notFiledWords(p.notFiled ?? []),
    };
  });
}

/** The button's line while a pass waits or runs. */
export const learningNow = (view: LearnedView | null): boolean => !!view && (view.running || view.waiting);
