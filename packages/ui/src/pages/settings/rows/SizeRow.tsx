import { useState } from 'react';
import { Slider } from '@nakama/kit';
import { COMPANION_SIZE, sizePercent } from '../../../lib/companionPrefs.ts';
import { Row, type RowProps } from './Row.tsx';

const SIZE_STEP = 0.05;

/** Size: the companion's on-screen scale. Saved when you let go of the slider. */
export function SizeRow({ prefs, save }: RowProps) {
  const [value, setValue] = useState(prefs.size);
  return (
    <Row
      title="Size"
      sentence="Make your companion smaller or larger on screen."
      below={(
        <div className="flex flex-col gap-1">
          <Slider
            label="Companion size"
            min={COMPANION_SIZE.min}
            max={COMPANION_SIZE.max}
            step={SIZE_STEP}
            value={value}
            onChange={setValue}
            onCommit={(v) => { if (v !== prefs.size) save({ size: v }); }}
            format={sizePercent}
          />
          <div className="flex justify-between text-caption text-ink-muted">
            <span>Small</span>
            <span>Large</span>
          </div>
        </div>
      )}
    >
      {null}
    </Row>
  );
}
