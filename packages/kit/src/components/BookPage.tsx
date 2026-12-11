import { Btn } from './Btn.tsx';
import { Card } from './Card.tsx';

/** One run of a book line: plain words, or a name the book set in `backticks`. */
export interface BookRun { text: string; name: boolean }
/** A book page's lines, grouped: a paragraph, or a run of "• " bullets as one list. */
export type BookBlock = { kind: 'para'; parts: BookRun[] } | { kind: 'bullets'; items: BookRun[][] };

const BULLET = '• ';

/** A line's runs: every other piece between backticks is a name. */
function runs(line: string): BookRun[] {
  return line.split('`').map((text, i) => ({ text, name: i % 2 === 1 })).filter((r) => r.text !== '');
}

/** The book's text lines as blocks: each line a paragraph, or a bullet joined to the bullets beside it. */
export function bookLines(text: readonly string[]): BookBlock[] {
  const out: BookBlock[] = [];
  for (const line of text) {
    if (line.startsWith(BULLET)) {
      const item = runs(line.slice(BULLET.length));
      const last = out[out.length - 1];
      if (last?.kind === 'bullets') last.items.push(item);
      else out.push({ kind: 'bullets', items: [item] });
    } else out.push({ kind: 'para', parts: runs(line) });
  }
  return out;
}

function Runs({ parts }: { parts: BookRun[] }) {
  return <>{parts.map((r, i) => (r.name ? <code key={i} className="font-mono text-mono text-ink">{r.text}</code> : <span key={i}>{r.text}</span>))}</>;
}

/**
 * One page of a book read in the app (the companion's Spellbook): its title, its paragraphs and "• " bullets with the
 * `names` set in mono, and the exact command lines for the page, one per line, plain text a person can select or copy.
 * `onCopy` adds a Copy per line and hands that line back (the screen writes it to the clipboard); `copied` names the
 * line just copied, which then says Copied. A page with no command lines has no command block.
 */
export function BookPage({ title, text, commands = [], onCopy, copied = null }: {
  title: string;
  text: readonly string[];
  commands?: readonly string[];
  onCopy?: (line: string) => void;
  copied?: string | null;
}) {
  return (
    <div data-kit="book-page" className="contents">
      <Card title={title}>
        {bookLines(text).map((b, i) =>
          b.kind === 'para' ? (
            <p key={i} className="text-body text-ink"><Runs parts={b.parts} /></p>
          ) : (
            <ul key={i} className="flex flex-col gap-1 list-disc pl-5 text-body text-ink">
              {b.items.map((item, k) => <li key={k}><Runs parts={item} /></li>)}
            </ul>
          ),
        )}
        {commands.length > 0 && (
          <div data-kit-part="commands" className="flex flex-col gap-2">
            <span className="text-eyebrow uppercase text-ink-muted">Command lines</span>
            {commands.map((line) => (
              <div key={line} className="flex items-center gap-2 px-3 py-2 rounded-control border border-line bg-surface-raised">
                <code className="flex-1 min-w-0 font-mono text-mono text-ink break-all select-all">{line}</code>
                {onCopy && (
                  <Btn variant="quiet" aria-label={`Copy ${line}`} onClick={() => onCopy(line)}>
                    {copied === line ? 'Copied' : 'Copy'}
                  </Btn>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
