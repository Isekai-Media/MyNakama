import { Row, Switch, type RowProps } from './Row.tsx';

/** Sleep when fullscreen: the desktop presenter reads it and yields to a fullscreen app. */
export function SleepRow({ prefs, save, locked }: RowProps) {
  return (
    <Row title="Sleep when fullscreen" sentence="Pause your companion while a game or a video fills the screen." locked={locked}>
      <Switch on={prefs.sleepWhenFullscreen} label="Sleep when fullscreen" disabled={Boolean(locked)} onChange={(on) => save({ sleepWhenFullscreen: on })} />
    </Row>
  );
}
