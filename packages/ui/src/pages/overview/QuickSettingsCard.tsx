import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Btn, Card, Icon, ListRow, Slider, Toggle } from '@nakama/kit';
import { COMPANION_SIZE, quietSummary } from '../../lib/companionPrefs.ts';
import { useSettings } from '../../store/settings.ts';

const pct = (size: number) => Math.round(size * 100);
const SIZE_STEP_PCT = 5;

/**
 * Quick settings: the two companion settings changed most often, saved as they change (the same saves as
 * Settings, where the rest live). The size is saved when the slider is let go, never on every step.
 */
export function QuickSettingsCard({ connected, className }: { connected: boolean; className: string }) {
  const navigate = useNavigate();
  const prefs = useSettings((s) => s.snapshot?.settings.companion);
  const error = useSettings((s) => s.error);
  const save = useSettings((s) => s.save);
  const [dragged, setDragged] = useState<number | null>(null);
  const sent = useRef<number | null>(null);

  useEffect(() => {
    if (!connected || useSettings.getState().snapshot) return undefined;
    const controller = new AbortController();
    void useSettings.getState().load(controller.signal);
    return () => controller.abort();
  }, [connected]);

  const size = prefs ? pct(prefs.size) : pct(COMPANION_SIZE.default);
  const commitSize = (value: number) => {
    if (!prefs || value === size || value === sent.current) return;
    sent.current = value;
    void save({ companion: { size: value / 100 } }).finally(() => {
      sent.current = null;
      setDragged(null);
    });
  };

  return (
    <Card icon="settings" title="Quick settings" subtitle="Common controls for your companion." loading={connected && !prefs && !error} className={className}>
      <ListRow
        icon="moon"
        title="Quiet hours"
        detail={prefs?.quietHours.enabled ? `${quietSummary(prefs.quietHours)}. Talking still works.` : 'No idle thoughts or alert reactions. Talking still works.'}
        wrap
        action={(
          <Toggle
            checked={prefs?.quietHours.enabled ?? false}
            disabled={!prefs}
            label="Quiet hours"
            onChange={(on) => void save({ companion: { quietHours: { enabled: on } } })}
          />
        )}
      />
      <ListRow
        icon="expand"
        title="Size"
        detail="Make your companion smaller or larger on screen."
        wrap
        below={(
          <Slider
            label="Companion size"
            value={dragged ?? size}
            min={pct(COMPANION_SIZE.min)}
            max={pct(COMPANION_SIZE.max)}
            step={SIZE_STEP_PCT}
            disabled={!prefs}
            onChange={setDragged}
            onCommit={commitSize}
            format={(v) => `${v}%`}
          />
        )}
      />
      {error && <span role="alert" className="text-caption text-action">{error}</span>}
      <Btn variant="quiet" icon={<Icon name="settings" />} onClick={() => navigate('/settings')}>All settings</Btn>
    </Card>
  );
}
