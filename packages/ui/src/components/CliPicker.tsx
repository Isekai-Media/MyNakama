import { useEffect, useState } from 'react';
import { detectCli } from '../api/cli.ts';
import { TextInput } from './Field.tsx';
import { CLI_ADAPTERS, type CliAdapterId } from '@nakama/contracts/cli';

interface CliPreset {
  id: CliAdapterId | 'custom';
  label: string;
  command: string;
  args: string[];
  hint?: string;
}

/** First-sign-in hints per CLI; the names and commands come from the companion-CLI registry. */
const SIGN_IN_HINTS: Record<CliAdapterId, string> = {
  claude: 'Run `claude` once and sign in before enabling.',
  codex: 'Run `codex` once to authenticate.',
  grok: 'Run `grok` once to sign in.',
  gemini: 'Run `gemini` once and sign in with Google before enabling.',
};

/** One source of truth: the daemon's registry (cli/adapters.ts), plus a free-form Custom. */
export const CLI_PRESETS: CliPreset[] = [
  ...CLI_ADAPTERS.map((a) => ({ id: a.id, label: a.label, command: a.command, args: [], hint: `${a.label}. ${SIGN_IN_HINTS[a.id]}` })),
  { id: 'custom', label: 'Custom', command: '', args: [], hint: 'Bring your own CLI — any interactive command works.' },
];

export const COMPANION_OVERRIDE_HINT =
  'A companion brain chosen in Settings overrides this command and model on the next session; this one applies only while none is chosen.';

interface CliPickerProps {
  command: string;
  args: string[];
  onChange: (next: { command: string; args: string[] }) => void;
}

export function CliPicker({ command, args, onChange }: CliPickerProps) {
  const matched = CLI_PRESETS.find((p) => p.id !== 'custom' && p.command === command.trim());
  const selected = matched?.id ?? 'custom';
  const hint = (matched ?? CLI_PRESETS.find((p) => p.id === 'custom'))?.hint;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {CLI_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => onChange({ command: preset.command, args: preset.args })}
            className={[
              'text-xs px-2.5 py-1 rounded-md border',
              selected === preset.id
                ? 'bg-accent/20 border-accent text-zinc-100'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700',
            ].join(' ')}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <TextInput
          value={command}
          onChange={(e) => onChange({ command: e.target.value, args })}
          placeholder="executable on PATH or absolute path"
          className="flex-1 font-mono"
        />
        <Availability command={command} />
      </div>

      {hint && <p className="text-[11px] text-zinc-500">{hint}</p>}
      <p className="text-[11px] text-zinc-500">{COMPANION_OVERRIDE_HINT}</p>
    </div>
  );
}

function Availability({ command }: { command: string }) {
  const [state, setState] = useState<'idle' | 'checking' | 'ok' | 'missing'>('idle');
  const [path, setPath] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = command.trim();
    if (!trimmed) {
      setState('idle');
      setPath(null);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setState('checking');

    const t = setTimeout(() => {
      detectCli(trimmed, controller.signal)
        .then((res) => {
          if (cancelled) return;
          setState(res.available ? 'ok' : 'missing');
          setPath(res.path);
        })
        .catch(() => {
          if (!cancelled) setState('missing');
        });
    }, 250);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(t);
    };
  }, [command]);

  if (state === 'idle') return null;
  if (state === 'checking') {
    return <span className="text-[11px] text-zinc-500">checking…</span>;
  }
  if (state === 'ok') {
    return (
      <span className="text-[11px] text-ok flex items-center gap-1" title={path ?? ''}>
        ✓ on PATH
      </span>
    );
  }
  return (
    <span className="text-[11px] text-action" title="Not found on PATH">
      ✗ not found
    </span>
  );
}
