import { useEffect, useState } from 'react';
import { Btn } from '@nakama/kit';
import { usePersonas } from '../store/personas.ts';
import { startPersona } from '../api/persona-runtime.ts';
import { personaShownName } from '../hooks/usePersonaNameMap.ts';

/** With no runtime module yet, the user chooses a Start; no local active persona is invented. */
export function TalkStartChoices({ personaId }: { personaId?: string }) {
  const { order, byId, refresh } = usePersonas();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { void refresh(); }, [refresh]);
  return <div className="flex flex-wrap gap-2">
    {(personaId ? [personaId] : order).map(id => <Btn key={id} variant="primary" disabled={busy}
      onClick={async () => { setBusy(true); setError(''); try { await startPersona(id); } catch (e) { setError(e instanceof Error ? e.message : 'Could not start persona'); } finally { setBusy(false); } }}>
      Start {byId[id] ? personaShownName(byId[id]) : id}
    </Btn>)}
    {error && <p role="alert" className="text-caption text-action">{error}</p>}
  </div>;
}
