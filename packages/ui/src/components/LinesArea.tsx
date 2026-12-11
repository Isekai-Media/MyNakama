import { useEffect, useState } from 'react';
import { TextArea } from './Field.tsx';

/** A typed text as its list: one entry per line, trimmed, empty lines left out. */
export function linesOf(text: string): string[] {
  return text.split('\n').map((s) => s.trim()).filter(Boolean);
}

/**
 * A list edited one entry per line. The text being typed is the field's own, so Enter opens a new line (a list
 * rebuilt on every key would drop it); the list it holds goes to `onChange`. A list changed from outside (a batch
 * added, Discard) replaces the text.
 */
export function LinesArea({ value, onChange, rows = 3, placeholder, label }: {
  value: readonly string[];
  onChange: (next: string[]) => void;
  rows?: number;
  placeholder?: string;
  label?: string;
}) {
  const [text, setText] = useState(() => value.join('\n'));
  const joined = value.join('\n');
  useEffect(() => {
    setText((current) => (linesOf(current).join('\n') === joined ? current : joined));
  }, [joined]);
  return (
    <TextArea
      aria-label={label}
      value={text}
      rows={rows}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        onChange(linesOf(e.target.value));
      }}
    />
  );
}
