import { useEffect, useState } from 'react';
import { BookPage, Btn, EmptyState, Icon, ListRow } from '@nakama/kit';
import type { SpellbookChapterId } from '@nakama/contracts/spellbook';
import { readSpellbook, type SpellbookRead } from '../../../api/spellbook.ts';
import { SPELLBOOK_COPY, spellbookView, type SpellbookView } from '../../../adapters/spellbook.ts';
import { useConnectorHealth } from '../../../store/connectorHealth.ts';

/** The Studio's companion: its id, null when there is none, undefined while it is read. */
type StudioCompanion = string | null | undefined;

/** The selected companion's book, read from the daemon (`GET /api/spellbook`) once per companion, and again each time a
 *  connector's health changes (`connector.health`), so a chapter locks and unlocks live. Only a companion switch blanks it. */
function useSpellbook(companion: StudioCompanion): SpellbookRead | undefined {
  const [read, setRead] = useState<SpellbookRead | undefined>(undefined);
  const health = useConnectorHealth((s) => s.revision);
  useEffect(() => { setRead(undefined); }, [companion]);
  useEffect(() => {
    if (!companion) return;
    const abort = new AbortController();
    readSpellbook(abort.signal).then((r) => { if (!abort.signal.aborted) setRead(r); }, () => undefined);
    return () => abort.abort();
  }, [companion, health]);
  return read;
}

/** The Spellbook tab: the selected companion's book, read only. It opens on the index;
 *  a chapter's row jumps to it, and its Index button jumps back. A command line's Copy writes it to the clipboard. */
export function SpellbookTab({ companion }: { companion: StudioCompanion }) {
  const read = useSpellbook(companion);
  const [chapter, setChapter] = useState<SpellbookChapterId | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => { setChapter(null); setCopied(null); }, [companion]);
  const onCopy = (line: string) => {
    void navigator.clipboard?.writeText(line).then(() => setCopied(line), () => undefined);
  };
  return <SpellbookBook view={spellbookView(companion, read)} chapter={chapter} onChapter={setChapter} onCopy={onCopy} copied={copied} />;
}

export interface SpellbookBookProps {
  view: SpellbookView;
  chapter: SpellbookChapterId | null;
  onChapter: (id: SpellbookChapterId | null) => void;
  onCopy: (line: string) => void;
  copied: string | null;
}

/** The book as the Grimoire lays it out: the index of chapters, or one chapter's pages in order; or its plain state. */
export function SpellbookBook({ view, chapter, onChapter, onCopy, copied }: SpellbookBookProps) {
  if (view.kind === 'state') {
    return <EmptyState icon={view.status === 'unavailable' ? 'alert' : 'info'} title={view.title} body={view.body} />;
  }
  const open = chapter ? view.chapters.find((c) => c.id === chapter) : undefined;
  if (!open) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-section text-ink">{view.title}</span>
          {view.subtitle && <span className="text-caption text-ink-muted">{view.subtitle}</span>}
        </div>
        <div className="flex flex-col gap-1">
          {view.index.map((r) => <ListRow key={r.id} icon={r.icon} title={r.title} detail={`${r.pages} · ${r.detail}`} onOpen={() => onChapter(r.id)} />)}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-section text-ink">{open.title}</span>
        <span className="text-caption text-ink-muted">{open.overview}</span>
      </div>
      <div>
        <Btn variant="quiet" icon={<Icon name="menu" />} onClick={() => onChapter(null)}>{SPELLBOOK_COPY.index}</Btn>
      </div>
      {open.pages.map((p, i) => <BookPage key={`${i}:${p.title}`} title={p.locked ? `${p.title} · ${SPELLBOOK_COPY.locked}` : p.title} text={p.text} commands={p.commands} onCopy={onCopy} copied={copied} />)}
    </div>
  );
}
