import { useEffect, useState } from 'react';
import { Btn } from '@nakama/kit';
import { Icon } from '@nakama/kit';
import { formatReadout } from '../../lib/companionMotion.ts';
import type { PreviewBridge } from './usePreviewBridge.ts';

const SHOWCASE_TITLE = 'Tour every movement back to back on the preview (never on your stream), with a live readout';
const SHOWCASE_SOON = 'The Showcase needs the preview to be ready';

/** The Showcase: on the preview only (the studio's and its Pop out), with its readout beside it while it runs. */
export function ShowcaseControl({ bridge }: { bridge: PreviewBridge }) {
  const [on, setOn] = useState(false);
  const { readout, can, showcase } = bridge;
  // The preview's last readout says it stopped (a reload, or it ran out): the button follows.
  useEffect(() => {
    if (readout && !readout.running) setOn(false);
  }, [readout]);
  useEffect(() => {
    if (!can.showcase) setOn(false);
  }, [can.showcase]);

  const toggle = () => {
    const next = !on;
    setOn(next);
    showcase(next);
  };
  return (
    <div className="flex items-center gap-2 min-w-0">
      <Btn
        variant={on ? 'primary' : 'neutral'}
        icon={<Icon name="star" />}
        disabled={!can.showcase}
        onClick={toggle}
        title={can.showcase ? SHOWCASE_TITLE : SHOWCASE_SOON}
        aria-pressed={on}
      >
        {on ? 'Stop showcase' : 'Showcase'}
      </Btn>
      {on && readout?.running && (
        <span role="status" className="text-mono font-mono text-ink-muted whitespace-nowrap">{formatReadout(readout)}</span>
      )}
    </div>
  );
}
