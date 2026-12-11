import { useEffect, useState } from 'react';
import { Select } from '@nakama/kit';
import { displayLabel, listDisplays, resolveDisplay, type Display } from '../../../lib/displays.ts';
import { Row, type RowProps } from './Row.tsx';

const MAIN_DISPLAY = 'Main display';

/** Monitor: the real displays (the desktop app lists them); stored by stable id, and the main
 *  display stands in when the saved one is gone. */
export function MonitorRow({ prefs, save, locked }: RowProps) {
  const [displays, setDisplays] = useState<Display[]>([]);

  useEffect(() => {
    let alive = true;
    void listDisplays().then((list) => {
      if (alive) setDisplays(list);
    });
    return () => {
      alive = false;
    };
  }, []);

  const current = resolveDisplay(prefs.monitor, displays) ?? '';
  const choices = displays.length === 0 ? [{ id: '', label: MAIN_DISPLAY }] : displays.map((d, i) => ({ id: d.id, label: displayLabel(d, i) }));
  return (
    <Row title="Monitor" sentence="Choose which display your companion shows on." locked={locked}>
      <Select
        label="Monitor"
        hideLabel
        value={current}
        choices={choices}
        disabled={Boolean(locked)}
        hint={locked}
        onChange={(id) => { if (!locked) save({ monitor: id || null }); }}
      />
    </Row>
  );
}
