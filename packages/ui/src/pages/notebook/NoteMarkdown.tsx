import { Fragment } from 'react';
import { DataTable } from '@nakama/kit';
import { entryWhen } from './notebookView.ts';
import { parseInline, parseNote, plainText, type Block, type ListItem } from './markdown.ts';

/** One line's inline marks as elements; every piece of text is a React text node, never markup. */
function Line({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((p, i) => {
        if (p.kind === 'strong') return <strong key={i} className="font-medium">{p.text}</strong>;
        if (p.kind === 'em') return <em key={i}>{p.text}</em>;
        if (p.kind === 'code') return <code key={i} className="type-code">{p.text}</code>;
        return <Fragment key={i}>{p.text}</Fragment>;
      })}
    </>
  );
}

/** A list item; the notebook's dated entry (`2026-11-14 18:03 (voice): …`) shows its when and who quietly first. */
function Item({ item }: { item: ListItem }) {
  const entry = entryWhen(`- ${item.text}`);
  return (
    <li className="type-body">
      {entry ? <><span className="type-hint">{`${entry.when} · ${entry.by} · `}</span><Line text={entry.text} /></> : <Line text={item.text} />}
      {item.sub.map((s, i) => <span key={i} className="block type-hint italic">{s}</span>)}
    </li>
  );
}

/** A note's headings on the kit's text rules: the note's title in its own colour (the page-title rule),
 *  then each level quieter than its parent. */
const HEADING_CLASS = ['type-page-title', 'type-section', 'type-subheader'] as const;

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case 'meta':
      return <p className="type-hint">{block.lines.join(' · ')}</p>;
    case 'heading': {
      const cls = HEADING_CLASS[Math.min(block.level, 3) - 1]!;
      if (block.level === 1) return <h2 className={cls}><Line text={block.text} /></h2>;
      if (block.level === 2) return <h3 className={cls}><Line text={block.text} /></h3>;
      return <h4 className={cls}><Line text={block.text} /></h4>;
    }
    case 'paragraph':
      return <p className="type-body break-words">{block.lines.map((l, i) => <Fragment key={i}>{i > 0 && <br />}<Line text={l} /></Fragment>)}</p>;
    case 'list': {
      const items = block.items.map((it, i) => <Item key={i} item={it} />);
      return block.ordered ? <ol className="list-decimal pl-6 flex flex-col gap-1">{items}</ol> : <ul className="list-disc pl-6 flex flex-col gap-1">{items}</ul>;
    }
    case 'table':
      return <DataTable label="A table in this note" columns={block.columns.map(plainText)} rows={block.rows.map((r, i) => ({ key: String(i), cells: r.map(plainText) }))} />;
    case 'quote':
      return <p className="type-body italic pl-3">{block.lines.map((l, i) => <Fragment key={i}>{i > 0 && <br />}<Line text={l} /></Fragment>)}</p>;
    case 'code':
      return <pre className="type-code whitespace-pre-wrap break-words">{block.text}</pre>;
    case 'rule':
      return <hr className="my-1" />;
  }
}

/**
 * A notebook file as the page shows it. A markdown note is read by the small parser (`markdown.ts`) and built as
 * elements: headings, paragraphs, lists, a kit table, quotes and code. A `.txt` file is shown as its plain lines.
 * Nothing here takes an HTML string: a note's own `<script>` or `<img onerror>` is text.
 */
export function NoteMarkdown({ text, ext }: { text: string; ext: 'md' | 'txt' }) {
  if (ext === 'txt') {
    return <div className="flex flex-col gap-1">{text.split(/\r?\n/).map((l, i) => <p key={i} className="type-body whitespace-pre-wrap break-words">{l}</p>)}</div>;
  }
  return <div className="flex flex-col gap-2 min-w-0">{parseNote(text).map((b, i) => <BlockView key={i} block={b} />)}</div>;
}
