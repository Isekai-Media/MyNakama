import { useCallback, useEffect, useState } from 'react';
import { Btn, Card, Collapsible, ConfirmDialog, EmptyState, TextField } from '@nakama/kit';
import { clearAbout, editAbout, getGeneral, type AboutWhich, type GeneralView } from '../../api/secondBrain.ts';
import { readSpellbook, type Spellbook } from '../../api/spellbook.ts';
import { aboutViews, byLine, coreChapters, type AboutView } from './generalView.ts';
import { GENERAL_SECTION, closedFirst } from './folded.ts';
import {
  ABOUT_COMPANION_SUBTITLE, ABOUT_EMPTY, ABOUT_YOU_SUBTITLE, CANCEL, CLEAR, CLEAR_TITLE, CORE_SUBTITLE, CORE_TITLE, EDIT, GENERAL_SUBTITLE,
  GENERAL_TITLE, LOCKED_BADGE, MAP_SUBTITLE, MAP_TITLE, SAVE, clearQuestion,
} from './secondBrainLabels.ts';

/** A fold's title on the text rules: a section header, or a sub-header under one. The kit's fold draws
 *  its title as a small caption; the rule sets its own size, colour, case and tracking over it, so a parent always
 *  reads louder than its child. */
const Section = ({ text }: { text: string }) => <span className="type-section">{text}</span>;
const Sub = ({ text }: { text: string }) => <span className="type-subheader">{text}</span>;

/**
 * Second brain → General (the decisions of 2026-11-28): the
 * locked core, read only (the spellbook as the daemon serves it, the protocol, the rules); About you and About
 * companion, which the agents grow and the user edits or clears; and the pillars map as the Brain is told it. The four
 * sections start collapsed; the folder opens from the Memories card. Nothing
 * here can write the core: there is no call for it.
 */
export function GeneralCard() {
  const [general, setGeneral] = useState<GeneralView | null>(null);
  const [book, setBook] = useState<Spellbook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ which: AboutWhich; text: string } | null>(null);
  const [clearing, setClearing] = useState<AboutView | null>(null);
  const [busy, setBusy] = useState(false);

  const read = useCallback(async (signal?: AbortSignal) => {
    try {
      const [g, b] = await Promise.all([getGeneral(signal), readSpellbook(signal).catch(() => null)]);
      if (signal?.aborted) return;
      setGeneral(g); setBook(b?.state === 'book' ? b.book : null); setError(null);
    } catch {
      if (!signal?.aborted) setError('General could not be read.');
    }
  }, []);
  useEffect(() => { const c = new AbortController(); void read(c.signal); return () => c.abort(); }, [read]);

  const act = async (job: () => Promise<unknown>) => {
    setBusy(true);
    try { await job(); await read(); setError(null); } catch { setError('That could not be saved.'); } finally { setBusy(false); }
  };

  const about = (a: AboutView, subtitle: string) => (
    <Collapsible key={a.which} id={`${GENERAL_SECTION}.about.${a.which}`} store={folds} title={<Section text={a.title} />} aside={a.facts.length ? `${a.facts.length} ${a.facts.length === 1 ? 'line' : 'lines'}` : undefined}>
      <div className="flex flex-col gap-2 pl-4" aria-label={a.title}>
        <p className="type-hint">{subtitle}</p>
        {a.locked.length > 0 && (
          <div className="flex flex-col gap-2" aria-label={`${a.title}, ${LOCKED_BADGE}`}>
            <span className="type-subheader">{LOCKED_BADGE}</span>
            {a.locked.map((l, i) => <p key={i} className="type-body pl-4">{l}</p>)}
          </div>
        )}
        {draft?.which === a.which ? (
          <>
            <TextField label={a.title} hideLabel multiline value={draft.text} onChange={(text) => setDraft({ which: a.which, text })} />
            <span className="flex gap-2">
              <Btn variant="primary" disabled={busy} onClick={() => void act(async () => { await editAbout(a.which, draft.text); setDraft(null); })}>{SAVE}</Btn>
              <Btn variant="secondary" disabled={busy} onClick={() => setDraft(null)}>{CANCEL}</Btn>
            </span>
          </>
        ) : (
          <>
            {a.facts.length ? a.facts.map((f, i) => <p key={i} className="type-body">{f}</p>) : <p className="type-hint">{ABOUT_EMPTY}</p>}
            {byLine(a) && <p className="type-hint">{byLine(a)}</p>}
            <span className="flex gap-2">
              <Btn variant="secondary" disabled={busy} onClick={() => setDraft({ which: a.which, text: a.text })}>{EDIT}</Btn>
              <Btn variant="secondary" disabled={busy || a.facts.length === 0} onClick={() => setClearing(a)}>{CLEAR}</Btn>
            </span>
          </>
        )}
      </div>
    </Collapsible>
  );

  const [you, companion] = general ? aboutViews(general) : [null, null];
  const chapters = coreChapters(book);
  const folds = closedFirst();
  return (
    <Card id="memory.notes.general" icon="layers" title={GENERAL_TITLE} subtitle={GENERAL_SUBTITLE} loading={!general && !error}>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
      {general && (
        <div className="flex flex-col gap-2">
          <Collapsible id={`${GENERAL_SECTION}.core`} store={folds} title={<Section text={CORE_TITLE} />} aside={LOCKED_BADGE}>
            <div className="flex flex-col gap-2 pl-4" aria-label={CORE_TITLE}>
              <p className="type-hint">{CORE_SUBTITLE}</p>
              {chapters.length === 0 && <EmptyState icon="layers" title="No spellbook yet" body="It is written when a companion is chosen." />}
              {chapters.map((c) => (
                <Collapsible key={c.id} id={`memory.general.core.${c.id}`} title={<Sub text={c.title} />} aside={`${c.pages.length} ${c.pages.length === 1 ? 'page' : 'pages'}`}>
                  <div className="flex flex-col gap-2 pl-4">
                    <p className="type-hint">{c.overview}</p>
                    {c.pages.map((p) => (
                      <div key={p.title} className="flex flex-col gap-0.5">
                        <span className="type-body">{p.title}</span>
                        {p.lines.map((l) => <code key={l} className="type-code pl-4 break-words">{l}</code>)}
                      </div>
                    ))}
                  </div>
                </Collapsible>
              ))}
              <Collapsible id="memory.general.core.protocol" title={<Sub text="How the Brain and its helpers talk" />} aside={`${general.core.protocol.length} parts`}>
                <div className="flex flex-col gap-2 pl-4">
                  {general.core.protocol.map((p) => (
                    <div key={p.name} className="flex flex-col gap-0.5"><code className="type-code break-words">{p.name}</code><span className="type-hint pl-4">{p.what}</span></div>
                  ))}
                </div>
              </Collapsible>
              <Collapsible id="memory.general.core.rules" title={<Sub text="The notebook's rules" />} aside={`${general.core.rules.length} rules`}>
                <div className="flex flex-col gap-2 pl-4">{general.core.rules.map((r) => <p key={r} className="type-body">{r}</p>)}</div>
              </Collapsible>
            </div>
          </Collapsible>
          {you && about(you, ABOUT_YOU_SUBTITLE)}
          {companion && about(companion, ABOUT_COMPANION_SUBTITLE)}
          <Collapsible id={`${GENERAL_SECTION}.map`} store={folds} title={<Section text={MAP_TITLE} />} aside={`${general.map.length} pillars`}>
            <div className="flex flex-col gap-2 pl-4" aria-label={MAP_TITLE}>
              <p className="type-hint">{MAP_SUBTITLE}</p>
              {general.map.map((l) => <p key={l} className="type-body">{l}</p>)}
            </div>
          </Collapsible>
        </div>
      )}
      {clearing && (
        <ConfirmDialog title={CLEAR_TITLE} question={clearQuestion(clearing.title)} confirmLabel={CLEAR} busy={busy}
          onConfirm={() => void act(async () => { await clearAbout(clearing.which); setClearing(null); })} onCancel={() => setClearing(null)} />
      )}
    </Card>
  );
}
