import { useState } from 'react';
import { closeAvatarRenderer } from '../../../api/avatar.ts';
import type { LiveConnections } from '../liveConnections.ts';
import { ObsCheck } from '../../../onboarding/streamer/ObsCheck.tsx';
import { TRANSPARENT_NOTE, obsSteps, type Pixels } from '../../../lib/streamerSetup.ts';

const COPIED_MS = 1500;

function connectedFor(since: number): string {
  const s = Math.max(0, Math.round((Date.now() - since) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}

/** Putting it in OBS: the link (the preview loads this very link), the Browser Source steps at the stage size, the
 *  read-only OBS check, and the live connections (close a stale or duplicate source). The count and every dot come
 *  from the one connection state the header reads too (liveConnections.ts): a socket that is connected but not live
 *  keeps its row, grey, with the reason beside it. */
export function ObsTab({ link, stage, connections, onClosed }: { link: string | null; stage: Pixels; connections: LiveConnections; onClosed: (id: string) => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-1.5">
        <h3 className="text-[10px] font-semibold text-ink-muted uppercase tracking-wider">Overlay link</h3>
        <div className="flex gap-1">
          <input readOnly value={link ?? ''} onFocus={(e) => e.currentTarget.select()} aria-label="Overlay link"
            className="flex-1 min-w-0 px-2 py-1 rounded-md bg-surface-raised border border-line text-[11px] font-mono text-ink" />
          <button
            type="button"
            disabled={!link}
            onClick={() => {
              if (!link) return;
              void navigator.clipboard?.writeText(link);
              setCopied(true);
              setTimeout(() => setCopied(false), COPIED_MS);
            }}
            className="px-2.5 py-1 rounded-md bg-accent text-white text-xs font-semibold disabled:opacity-40"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </section>
      <ol className="list-decimal ml-4 text-xs text-ink-muted leading-relaxed space-y-0.5">
        {obsSteps(stage).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      <p className="text-xs text-ink-muted">{TRANSPARENT_NOTE}</p>
      <ObsCheck />
      <section className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <h3 className="text-[10px] font-semibold text-ink-muted uppercase tracking-wider">Live connections</h3>
          <span className="text-[10px] text-ink-muted">{connections.count} live</span>
        </div>
        {connections.rows.length === 0 ? (
          <p className="text-xs text-ink-muted">None connected.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {connections.rows.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${c.live ? 'bg-ok' : 'bg-ink-muted'}`} />
                  <span className="whitespace-nowrap">{c.name}</span>
                  <span className="text-ink-muted truncate" title={c.note ?? undefined}>{c.note ?? connectedFor(c.since)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void closeAvatarRenderer(c.id).then(() => onClosed(c.id), () => undefined)}
                  className="px-1.5 py-0.5 rounded text-[10px] text-ink-muted hover:text-action hover:bg-surface-raised"
                >
                  Close
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
