import { useState } from 'react';
import { Btn, TextField } from '@nakama/kit';
import { saveUserName, userNameFromField } from '../../../api/userName.ts';
import { useSettings } from '../../../store/settings.ts';
import { Row } from './Row.tsx';

/** Draft words. */
const NAME_SENTENCE = 'What your companion calls you.';
export const NAME_NEUTRAL_HINT = 'Empty: your companion does not use a name for you.';

/** The name, in General: `PUT /api/settings/user-name` (api/userName.ts); an empty field clears it,
 *  and every persona's brief then uses the neutral wording. */
export function NameRow() {
  const stored = useSettings((s) => s.snapshot?.settings.userName ?? '');
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const text = draft ?? stored;
  const save = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await saveUserName(userNameFromField(text));
      await useSettings.getState().load();
      setDraft(null);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'The name could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Row title="Your name" sentence={NAME_SENTENCE}>
      <span className="flex items-end gap-2">
        <TextField label="Your name" hideLabel value={text} onChange={setDraft} hint={userNameFromField(text) === null ? NAME_NEUTRAL_HINT : undefined} error={problem} />
        <Btn variant="quiet" size="sm" disabled={busy || userNameFromField(text) === userNameFromField(stored)} onClick={() => void save()}>Save</Btn>
      </span>
    </Row>
  );
}
