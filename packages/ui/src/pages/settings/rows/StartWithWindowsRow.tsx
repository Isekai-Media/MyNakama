import { useEffect, useState } from 'react';
import { Row, Switch } from './Row.tsx';
import {
  readStartWithWindows,
  setStartWithWindows,
  START_WITH_WINDOWS_UNREAD,
  type StartWithWindows,
} from '../../../lib/startWithWindows.ts';

export const START_WITH_WINDOWS_LINE = 'Open Nakama when you sign in to Windows, for your user only.';

/** The row as shown: one switch and its one line; locked with the reason when this build may not change it. */
export function StartWithWindowsView({ state, error, onChange }: { state: StartWithWindows; error?: string; onChange: (on: boolean) => void }) {
  const locked = state.allowed ? undefined : (state.reason ?? undefined);
  return (
    <Row title="Start with Windows" sentence={START_WITH_WINDOWS_LINE} locked={error ?? locked}>
      <Switch on={state.on} label="Start with Windows" disabled={!state.allowed} onChange={onChange} />
    </Row>
  );
}

/** Start with Windows (General → About and privacy): reads the shell on show, writes only when the user flips it. */
export function StartWithWindowsRow() {
  const [state, setState] = useState<StartWithWindows>(START_WITH_WINDOWS_UNREAD);
  const [error, setError] = useState<string | undefined>();
  useEffect(() => {
    let live = true;
    readStartWithWindows().then((s) => { if (live) setState(s); }, (e: unknown) => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, []);
  const change = (on: boolean) => {
    setError(undefined);
    setStartWithWindows(on).then(setState, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  return <StartWithWindowsView state={state} error={error} onChange={change} />;
}
