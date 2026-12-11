import { useEffect, useRef, useState } from 'react';

const MAX_RAW_CHARS = 4096;

/**
 * Collapsible diagnostic pane that shows the most recent PTY bytes with ANSI
 * escapes made visible. Useful when xterm rendering looks blank — confirms
 * data IS flowing through the WS, just not painting where the user expects.
 */
export function RawOutputPane({
  registerListener,
}: {
  registerListener: (cb: ((chunk: string) => void) | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const bufferRef = useRef('');

  useEffect(() => {
    registerListener((chunk) => {
      const next = bufferRef.current + chunk;
      bufferRef.current = next.length > MAX_RAW_CHARS ? next.slice(-MAX_RAW_CHARS) : next;
      setText(bufferRef.current);
    });
    return () => registerListener(null);
  }, [registerListener]);

  return (
    <div className="border-t border-zinc-800 bg-surface">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-4 py-2 flex items-center justify-between text-xs text-zinc-400 hover:text-zinc-200"
      >
        <span className="uppercase tracking-wider font-semibold">
          Raw PTY output (last {MAX_RAW_CHARS / 1024}KB)
        </span>
        <span className="text-zinc-500">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <pre className="max-h-[260px] overflow-auto px-4 py-3 text-[11px] font-mono text-zinc-300 whitespace-pre-wrap break-all bg-zinc-950">
{visibleAnsi(text) || '(no output yet)'}
        </pre>
      )}
    </div>
  );
}

/**
 * Replace non-printable bytes / common ANSI escapes with visible placeholders
 * so the user can see what the model emitted without xterm interpreting it.
 */
function visibleAnsi(s: string): string {
  return s
    .replace(/\x1b/g, '⟨ESC⟩')
    .replace(/\x07/g, '⟨BEL⟩')
    .replace(/\r/g, '⟨CR⟩')
    .replace(/\x00/g, '⟨NUL⟩');
}
