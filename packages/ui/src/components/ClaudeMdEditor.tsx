import { useEffect, useMemo, useRef, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { oneDark } from '@codemirror/theme-one-dark';
import { fetchClaudeMd, saveClaudeMd } from '../api/claudemd.ts';

/** The box's title, in the user's words: the file on disk is named by the brain, so the page never names it (R3). */
export const PERSONA_INSTRUCTIONS_TITLE = 'Persona instructions';

interface ClaudeMdEditorProps {
  personaId: string;
  /** Called after a successful save so the parent can show a restart banner. */
  onSaved?: () => void;
}

export function ClaudeMdEditor({ personaId, onSaved }: ClaudeMdEditorProps) {
  const [original, setOriginal] = useState<string | null>(null);
  const [draft, setDraft] = useState<string>('');
  const [path, setPath] = useState<string>('');
  const [exists, setExists] = useState<boolean>(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initialRef = useRef(true);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setOriginal(null);
    setError(null);
    initialRef.current = true;
    fetchClaudeMd(personaId, controller.signal)
      .then((res) => {
        if (cancelled) return;
        setOriginal(res.content);
        setDraft(res.content);
        setPath(res.path);
        setExists(res.exists);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'load failed');
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [personaId]);

  const dirty = useMemo(() => original !== null && draft !== original, [draft, original]);

  async function handleSave() {
    setBusy(true);
    setError(null);
    try {
      await saveClaudeMd(personaId, draft);
      setOriginal(draft);
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'save failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl bg-surface border border-zinc-800 p-5 flex flex-col gap-3">
      <header className="flex items-baseline justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold tracking-tight">{PERSONA_INSTRUCTIONS_TITLE}</h2>
          <p className="text-xs text-zinc-500 mt-1">
            Who your persona is and how it talks. It reads these each time it starts.
            {!exists && <span className="text-attention"> · not written yet: Save creates them</span>}
          </p>
          {path && (
            <p className="text-[11px] text-zinc-600 font-mono mt-1 break-all">{path}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-zinc-500">
            {dirty ? 'Unsaved changes' : 'Saved'}
          </span>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!dirty || busy}
            className="text-xs px-3 py-1 rounded-md bg-accent text-white hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed font-medium"
          >
            {busy ? 'Saving…' : 'Save instructions'}
          </button>
        </div>
      </header>

      {error && (
        <p className="text-xs text-action font-mono break-all rounded-md border border-action/40 bg-action/10 p-2">
          {error}
        </p>
      )}

      <div className="border border-zinc-800 rounded-md overflow-hidden">
        {original === null ? (
          <div className="p-4 text-xs text-zinc-500">Loading…</div>
        ) : (
          <CodeMirror
            value={draft}
            theme={oneDark}
            extensions={[markdown()]}
            onChange={(value) => setDraft(value)}
            basicSetup={{
              lineNumbers: true,
              foldGutter: true,
              highlightActiveLine: true,
              autocompletion: false,
              indentOnInput: false,
              tabSize: 2,
            }}
            height="420px"
          />
        )}
      </div>
    </section>
  );
}
