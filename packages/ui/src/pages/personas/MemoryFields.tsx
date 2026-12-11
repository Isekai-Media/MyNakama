import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getKnowledge, type KnowledgeView } from '../../api/knowledge.ts';
import type { PersonaConfig } from '../../api/types.ts';
import { Checkbox, Field } from '../../components/Field.tsx';
import { displayPath } from '../../lib/displayPath.ts';
import { useSettings } from '../../store/settings.ts';
import { pathLine } from '../settings/panels/knowledgeView.ts';

/** Where the save location is changed: Settings › Notes folder (the panel that owns the notes folder and the memory file). */
export const MEMORY_SETTINGS_PATH = '/settings/more/knowledge';
/** The link's words (2026-11-24: "a little label … edit in settings"). */
const MEMORY_SETTINGS_LINK = 'Edit in Settings › Memory';

/**
 * The memory choices, asked as the user's own preference (ruling 8): what this persona keeps about
 * itself, and whether it recognises the people in chat (their visits, their comebacks), kept for good. Shared by the
 * editor's Memory tab and the new persona flow.
 */
export function PersonaMemoryQuestions({ memory, onChange }: {
  memory: PersonaConfig['memory'];
  onChange: (memory: PersonaConfig['memory']) => void;
}) {
  return (
    <>
      <Field label="Remember what it learns about itself?">
        <Checkbox
          checked={memory.personaMemoryEnabled}
          onChange={(v) => onChange({ ...memory, personaMemoryEnabled: v })}
          label={memory.personaMemoryEnabled ? 'Yes, keep its own notes' : 'No'}
          hint="Its own memory notes go into every conversation, so it stays the same character from stream to stream."
        />
      </Field>
      <Field label="Recognise returning viewers?">
        <Checkbox
          checked={memory.viewerMemoryEnabled}
          onChange={(v) => onChange({ ...memory, viewerMemoryEnabled: v })}
          label={memory.viewerMemoryEnabled ? 'Yes, greet them as regulars' : 'No'}
          hint="It notices who comes back, counts their visits and remembers what you talked about. These records are kept for good, by each viewer's account (a new username is still the same viewer)."
        />
      </Field>
    </>
  );
}

/** The location line, from the notes folder the daemon reports (pure: the caller reads it). */
function showMemoryLocation(view: KnowledgeView | null, failed: boolean, dataDir: string | null): string {
  if (failed) return 'The save location could not be read.';
  if (!view) return 'Reading where it saves…';
  return pathLine(view, (p) => displayPath(p, { dataDir }));
}

/** Where this persona saves, read-only, with the one link to where it is changed (Settings). */
export function MemoryLocation() {
  const [view, setView] = useState<KnowledgeView | null>(null);
  const [failed, setFailed] = useState(false);
  const dataDir = useSettings((s) => s.snapshot?.settings.dataDir ?? null);
  useEffect(() => {
    const controller = new AbortController();
    getKnowledge(controller.signal).then(setView, () => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);
  return (
    <Field label="Where it saves" hint="Read only here. The folder is the same for every persona.">
      <p className="text-body font-mono text-ink break-all" aria-readonly="true">{showMemoryLocation(view, failed, dataDir)}</p>
      <Link to={MEMORY_SETTINGS_PATH} className="text-caption text-accent hover:underline">{MEMORY_SETTINGS_LINK}</Link>
    </Field>
  );
}
