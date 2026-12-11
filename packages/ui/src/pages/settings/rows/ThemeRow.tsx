import { Segmented } from '@nakama/kit';
import { DEFAULT_THEME, THEMES } from '../../../lib/theme.ts';
import { useTheme } from '../../../store/theme.ts';
import { Row } from './Row.tsx';

const THEME_SENTENCE = 'Dark, light or purple; this is kept on this computer.';

/** Theme: the one place the app's theme is chosen (lib/theme.ts), applied at once and kept per viewer. */
export function ThemeRow() {
  const theme = useTheme((s) => s.theme);
  const setTheme = useTheme((s) => s.set);
  return (
    <Row title="Theme" sentence={THEME_SENTENCE}>
      <Segmented label="Theme" hideLabel choices={THEMES} value={theme} isDefault={theme === DEFAULT_THEME} onPick={setTheme} />
    </Row>
  );
}
