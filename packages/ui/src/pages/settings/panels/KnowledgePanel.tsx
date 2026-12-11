import { useCallback, useEffect, useState } from 'react';
import { Btn, Card, ListRow, TextField, Toggle, type IconName } from '@nakama/kit';
import { changeKnowledgeRoot, getKnowledge, KnowledgeRefusal, revealKnowledge, type ChangeMode, type KnowledgeChanged, type KnowledgeView } from '../../../api/knowledge.ts';
import { getRecordStatus, moveRecordToPrivate, setRecordSaving, type RecordStatus } from '../../../api/record.ts';
import { displayPath } from '../../../lib/displayPath.ts';
import { useSettings } from '../../../store/settings.ts';
import { folderPicker } from './folderPicker.ts';
import {
  CHANGE_ORDER, CLOUD_STORE_WARNING, KNOWLEDGE_FAILED, KNOWLEDGE_SENTENCE, MODE_COPY, MOVE_TO_PRIVATE, NOTES_FIELD, NOTES_FIELD_HINT, NOTES_PLACEHOLDER,
  OLD_FOLDER_KEPT, ONLY_NOTES_MOVE, SAVING_LABEL, SAVING_OFF_NOTE, STORE_FAILED, STORE_IN_PRIVATE, STORE_OFF_LINE, STORE_SENTENCE,
  countLine, knowledgeNotices, pathLine, privateLine, storeLine, type ShowPath,
} from './knowledgeView.ts';

type ChangeOutcome = { ok: true; changed: KnowledgeChanged } | { ok: false; message: string; suggest?: string };

/** With no base known, a path is its last segment (lib/displayPath.ts): never the home folder. */
const lastSegment: ShowPath = (p) => displayPath(p, {});
const MODE_ICON: Record<ChangeMode, IconName> = { move: 'popOut', copy: 'layers', fresh: 'plus' };

/** One path change: the typed path (empty = the default folder) with the mode the user picked. A refusal comes back as
 *  its plain reason and, for a folder that already holds other files, the folder the daemon offers instead. */
export async function runChange(path: string, mode: ChangeMode, deps: { change: typeof changeKnowledgeRoot } = { change: changeKnowledgeRoot }): Promise<ChangeOutcome> {
  const target = path.trim() || null;
  try {
    return { ok: true, changed: await deps.change(target, mode) };
  } catch (err) {
    if (err instanceof KnowledgeRefusal) return { ok: false, message: err.message, ...(err.suggest ? { suggest: err.suggest } : {}) };
    return { ok: false, message: err instanceof Error ? err.message : 'the folder could not be changed' };
  }
}

/** Where the notes are, how many, how big, what to know; Reveal (no hooks). */
export function KnowledgeStatusCard({ view, failed, revealing, onReveal, show = lastSegment }: { view: KnowledgeView | null; failed: boolean; revealing: boolean; onReveal: () => void; show?: ShowPath }) {
  return (
    <Card icon="edit" title="Notes folder" subtitle={KNOWLEDGE_SENTENCE} loading={view === null && !failed}>
      {failed && <p role="alert" className="text-caption text-action">{KNOWLEDGE_FAILED}</p>}
      {view && (
        <>
          <p className="text-body text-ink font-mono">{pathLine(view, show)}</p>
          <p className="text-caption text-ink-muted">{countLine(view)}</p>
          {knowledgeNotices(view, show).map((n) => (
            <p key={n} role="status" className="text-caption text-attention">{n}</p>
          ))}
          <span><Btn variant="secondary" disabled={revealing} onClick={onReveal}>Show in the file manager</Btn></span>
        </>
      )}
    </Card>
  );
}

/**
 * The memory store (memory slice R5): the one file, its size and rows; the switch that stops the saving of what is
 * said; and, when its folder is cloud-synced, a warning with one click to Nakama's private folder (no hooks).
 */
export function MemoryStoreCard({ status, busy, error, onSaving, onMove, show = lastSegment }: {
  status: RecordStatus | null;
  busy: boolean;
  error: string | null;
  onSaving: (on: boolean) => void;
  onMove: () => void;
  show?: ShowPath;
}) {
  if (!status) return null;
  if (!status.on) {
    return (
      <Card icon="layers" title="The memory file" subtitle={STORE_SENTENCE}>
        <p role="status" className="text-caption text-attention">{STORE_OFF_LINE}</p>
      </Card>
    );
  }
  const saving = status.saving !== false;
  return (
    <Card icon="layers" title="The memory file" subtitle={STORE_SENTENCE}>
      <p className="text-body text-ink font-mono">{show(status.path)}</p>
      <p className="text-caption text-ink-muted">{storeLine(status)}</p>
      {status.notice && <p role="status" className="text-caption text-attention">{status.notice}</p>}
      {status.location === 'private' && <p className="text-caption text-ink-muted">{STORE_IN_PRIVATE}</p>}
      <div className="flex items-center gap-3">
        <Toggle checked={saving} label={SAVING_LABEL} disabled={busy} onChange={busy ? undefined : onSaving} />
        <span className="text-body text-ink">{SAVING_LABEL}</span>
      </div>
      {!saving && <p role="status" className="text-caption text-ink-muted">{SAVING_OFF_NOTE}</p>}
      {status.cloud === true && (
        <div className="flex flex-col gap-2">
          <p role="status" className="text-caption text-attention">{CLOUD_STORE_WARNING}</p>
          <p className="text-caption text-ink-muted">{privateLine(status, show)}</p>
          <span><Btn variant="secondary" disabled={busy} onClick={onMove}>{MOVE_TO_PRIVATE}</Btn></span>
        </div>
      )}
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
    </Card>
  );
}

/** The path change's three choices for one folder, none chosen for the user (no hooks). */
export function KnowledgeChangeDialog({ path, busy, refusal, onChoose, onCancel, onUseSuggestion, show = lastSegment }: {
  path: string;
  busy: boolean;
  refusal: { message: string; suggest?: string } | null;
  onChoose: (mode: ChangeMode) => void;
  onCancel: () => void;
  onUseSuggestion: (path: string) => void;
  show?: ShowPath;
}) {
  return (
    <div role="dialog" aria-label="Change the notes folder">
      <Card icon="edit" title="Change the notes folder" subtitle={`New folder: ${path.trim() ? show(path.trim()) : 'the default folder'}`}>
        <p className="text-caption text-ink-muted">{OLD_FOLDER_KEPT} {ONLY_NOTES_MOVE}</p>
        <div className="flex flex-col gap-2">
          {CHANGE_ORDER.map((mode) => (
            <ListRow key={mode} icon={MODE_ICON[mode]} title={MODE_COPY[mode].label} detail={MODE_COPY[mode].sentence} wrap onOpen={busy ? undefined : () => onChoose(mode)} />
          ))}
        </div>
        {refusal && (
          <div role="alert" className="flex flex-col gap-2">
            <p className="text-caption text-action">{refusal.message}</p>
            {refusal.suggest && (
              <span><Btn variant="secondary" disabled={busy} onClick={() => onUseSuggestion(refusal.suggest!)}>{`Use ${show(refusal.suggest)} instead`}</Btn></span>
            )}
          </div>
        )}
        <span><Btn variant="quiet" disabled={busy} onClick={onCancel}>Cancel</Btn></span>
      </Card>
    </div>
  );
}

/**
 * The notes location row: a folder typed in the kit's text field, or one picked (Browse…, or the daemon's suggestion),
 * which is shown by its name and never by its full path. Leaving it empty goes back to the default folder (no hooks).
 */
export function NotesLocationRow({ draft, picked, busy, browse, onType, onPick, onClearPick, onChange, show = lastSegment }: {
  draft: string;
  picked: string | null;
  busy: boolean;
  browse?: () => Promise<string | null>;
  onType: (text: string) => void;
  onPick: (path: string) => void;
  onClearPick: () => void;
  onChange: () => void;
  show?: ShowPath;
}) {
  return (
    <Card icon="edit" title={NOTES_FIELD} subtitle={ONLY_NOTES_MOVE} actions={<Btn variant="primary" disabled={busy} onClick={onChange}>Change folder…</Btn>}>
      {picked ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-body text-ink font-mono">{show(picked)}</span>
          <Btn variant="quiet" onClick={onClearPick}>Type a folder instead</Btn>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <span className="flex-1 min-w-0"><TextField label={NOTES_FIELD} hideLabel value={draft} placeholder={NOTES_PLACEHOLDER} hint={NOTES_FIELD_HINT} onChange={onType} mono /></span>
          {browse && <Btn variant="secondary" onClick={() => void browse().then((p) => { if (p) onPick(p); })}>Browse…</Btn>}
        </div>
      )}
    </Card>
  );
}

/**
 * Settings → Notes folder (the Nakama Knowledge Root contract, KR2): reads `GET /api/knowledge` on open, changes the
 * folder through a dialog (Move / Copy / Start fresh), and reveals it. The daemon validates every folder and never
 * deletes the old one; only the notes move, never the memory file. `browse` (the Tauri folder picker, when present)
 * picks a folder; the panel works without it. Every path is said through lib/displayPath.ts: the notes folder by its
 * name (it is what this panel is about), the memory file from the Nakama folder or Nakama's data.
 */
export function KnowledgePanel({ browse = folderPicker() }: { browse?: () => Promise<string | null> } = {}) {
  const [view, setView] = useState<KnowledgeView | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<{ message: string; suggest?: string } | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [store, setStore] = useState<RecordStatus | null>(null);
  const [storeBusy, setStoreBusy] = useState(false);
  const [storeError, setStoreError] = useState<string | null>(null);
  const dataDir = useSettings((s) => s.snapshot?.settings.dataDir ?? null);
  const showFolder: ShowPath = (p) => displayPath(p, { dataDir });
  const showFile: ShowPath = (p) => displayPath(p, { nakamaFolder: view?.root ?? null, dataDir });
  const target = picked ?? draft;

  const read = useCallback((signal?: AbortSignal) => {
    getKnowledge(signal).then((v) => { setView(v); setFailed(false); }, () => { if (!signal?.aborted) setFailed(true); });
    getRecordStatus(signal).then((s) => { setStore(s); setStoreError(null); }, () => { if (!signal?.aborted) setStoreError(STORE_FAILED); });
  }, []);
  /** One change to the store (the switch or the move), then a fresh read; a refusal is said in the card. */
  const changeStore = async (change: () => Promise<unknown>) => {
    setStoreBusy(true);
    setStoreError(null);
    try {
      await change();
      setStore(await getRecordStatus());
    } catch (err) {
      setStoreError(err instanceof Error ? err.message : STORE_FAILED);
    }
    setStoreBusy(false);
  };
  useEffect(() => {
    const controller = new AbortController();
    read(controller.signal);
    return () => controller.abort();
  }, [read]);

  const choose = async (mode: ChangeMode) => {
    setBusy(true);
    setRefusal(null);
    const outcome = await runChange(target, mode);
    setBusy(false);
    if (!outcome.ok) {
      setRefusal(outcome);
      return;
    }
    setOpen(false);
    setDraft('');
    setPicked(null);
    read();
  };

  const reveal = async () => {
    setRevealing(true);
    await revealKnowledge().catch(() => setFailed(true));
    setRevealing(false);
  };

  return (
    <div className="flex flex-col gap-4">
      <KnowledgeStatusCard view={view} failed={failed} revealing={revealing} onReveal={() => void reveal()} show={showFolder} />
      <NotesLocationRow
        draft={draft}
        picked={picked}
        busy={busy}
        browse={browse}
        onType={setDraft}
        onPick={setPicked}
        onClearPick={() => setPicked(null)}
        onChange={() => { setRefusal(null); setOpen(true); }}
        show={showFolder}
      />
      {open && (
        <KnowledgeChangeDialog
          path={target}
          busy={busy}
          refusal={refusal}
          onChoose={(mode) => void choose(mode)}
          onCancel={() => { setOpen(false); setRefusal(null); }}
          onUseSuggestion={(p) => { setPicked(p); setRefusal(null); }}
          show={showFolder}
        />
      )}
      <MemoryStoreCard status={store} busy={storeBusy} error={storeError} onSaving={(on) => void changeStore(() => setRecordSaving(on))} onMove={() => void changeStore(moveRecordToPrivate)} show={showFile} />
    </div>
  );
}
