import { useState } from 'react';
import { Btn, Icon } from '@nakama/kit';
import { writeStreamPage } from '../../api/record.ts';
import { PAGE_FAILED, PAGE_SAFE_TO_DELETE, WRITE_PAGE, WRITING_PAGE, pageWrittenLine } from './memoryView.ts';

interface StreamPageState { busy: boolean; written?: { path: string; lines: number }; failed?: boolean }

/** The button and what it last did. The path is the daemon's answer, drawn as text. */
export function StreamPageView({ state, onWrite }: { state: StreamPageState; onWrite: () => void }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="self-start">
        <Btn variant="secondary" icon={<Icon name="edit" />} loading={state.busy} onClick={onWrite}>{state.busy ? WRITING_PAGE : WRITE_PAGE}</Btn>
      </span>
      {state.written && <p className="type-hint break-all">{`${pageWrittenLine(state.written)} ${PAGE_SAFE_TO_DELETE}`}</p>}
      {state.failed && <p role="alert" className="text-caption text-action">{PAGE_FAILED}</p>}
    </div>
  );
}

/** One session's "write its page" button: the page is made again from the saved rows on every press. */
export function StreamPageButton({ id }: { id: number }) {
  const [state, setState] = useState<StreamPageState>({ busy: false });
  const write = () => {
    setState({ busy: true });
    writeStreamPage(id).then(
      (out) => setState({ busy: false, written: { path: out.path, lines: out.lines } }),
      () => setState({ busy: false, failed: true }),
    );
  };
  return <StreamPageView state={state} onWrite={write} />;
}
