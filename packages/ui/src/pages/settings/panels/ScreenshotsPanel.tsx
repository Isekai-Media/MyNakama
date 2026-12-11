/**
 * Settings → Screenshots: the one folder every OBS screenshot
 * Nakama takes is kept in (a folder per day), its count and size, Open folder, the one-line notice, and the optional
 * "keep the last N days". The first time a screenshot exists, the notice is marked seen here (once, ever); the app-wide
 * once-only notice is `screenshotNotice.ts`.
 */
import { useCallback, useEffect, useState } from 'react';
import { Btn, Card, Select, TextField } from '@nakama/kit';
import { LOOK_WIDTHS, SCREENSHOT_KEEP_DAYS, SCREENSHOT_NOTICE } from '@nakama/contracts/obs';
import { getScreenshots, markScreenshotNoticeSeen, revealScreenshots, setKeepDays, setLookWidth, type ScreenshotsStatus } from '../../../api/screenshots.ts';
import { displayPath } from '../../../lib/displayPath.ts';
import { useSettings } from '../../../store/settings.ts';
import { Switch } from '../rows/Row.tsx';
import { formatBytes } from './knowledgeView.ts';

export const SCREENSHOTS_TITLE = 'Screenshots';
const SCREENSHOTS_SENTENCE = 'The pictures of your OBS scene your companion takes when you ask it to look.';
export const SCREENSHOTS_FAILED = 'The screenshots folder could not be read; try again in a moment.';
export const OPEN_FOLDER = 'Open folder';
const PRUNE_LABEL = 'Delete old days on their own';
const PRUNE_SENTENCE = 'Off keeps every screenshot until you delete it.';
const KEEP_DAYS_LABEL = 'Keep the last days';
export const LOOK_WIDTH_LABEL = 'Look picture size';
const LOOK_WIDTH_SENTENCE = 'How wide the picture your companion reads is. Wider reads small text better and costs more of its tokens.';
/** One choice per offered width, with what it is good for. */
export const LOOK_WIDTH_CHOICES = LOOK_WIDTHS.map((w) => ({ id: String(w), label: w === 1280 ? `${w} px (reads a HUD or a sidebar list)` : `${w} px` }));
/** What "keep the last N days" starts at when it is switched on. */
export const KEEP_DAYS_WHEN_ON = 30;

type ShowPath = (p: string) => string;
const lastSegment: ShowPath = (p) => displayPath(p, {});

export function countLine(s: Pick<ScreenshotsStatus, 'count' | 'bytes' | 'days'>): string {
  const shots = `${s.count} ${s.count === 1 ? 'screenshot' : 'screenshots'}`;
  const days = `${s.days} ${s.days === 1 ? 'day' : 'days'}`;
  return `${shots} · ${formatBytes(s.bytes)} · ${days}`;
}

/** A typed day count, or null when it is not a whole number inside the limits. */
export function parseKeepDays(raw: string): number | null {
  const n = Number(raw.trim());
  return Number.isInteger(n) && n >= SCREENSHOT_KEEP_DAYS.min && n <= SCREENSHOT_KEEP_DAYS.max ? n : null;
}

/** The card itself (no hooks): path, counts, the notice, Open folder, and the keep setting. */
export function ScreenshotsCard({ status, failed, busy, error, onReveal, onKeep, onWidth, show = lastSegment }: {
  status: ScreenshotsStatus | null;
  failed: boolean;
  busy: boolean;
  error: string | null;
  onReveal: () => void;
  onKeep: (keepDays: number | null) => void;
  /** The Look's picture width changed. Absent: the choice is not shown. */
  onWidth?: (width: number) => void;
  show?: ShowPath;
}) {
  return (
    <Card icon="video" title={SCREENSHOTS_TITLE} subtitle={SCREENSHOTS_SENTENCE} loading={status === null && !failed}>
      {failed && <p role="alert" className="text-caption text-action">{SCREENSHOTS_FAILED}</p>}
      {status && (
        <>
          <p className="text-body text-ink font-mono">{show(status.path)}</p>
          <p className="text-caption text-ink-muted">{countLine(status)}</p>
          <p role="status" className="text-caption text-ink">{SCREENSHOT_NOTICE}</p>
          <span><Btn variant="secondary" disabled={busy} onClick={onReveal}>{OPEN_FOLDER}</Btn></span>
          {onWidth && (
            <div className="flex items-start justify-between gap-4">
              <span className="flex flex-col min-w-0">
                <span className="text-body text-ink">{LOOK_WIDTH_LABEL}</span>
                <span className="text-caption text-ink-muted">{LOOK_WIDTH_SENTENCE}</span>
              </span>
              <Select label={LOOK_WIDTH_LABEL} hideLabel value={String(status.lookWidth)} choices={LOOK_WIDTH_CHOICES} disabled={busy} onChange={(w) => onWidth(Number(w))} />
            </div>
          )}
          <div className="flex items-start justify-between gap-4">
            <span className="flex flex-col min-w-0">
              <span className="text-body text-ink">{PRUNE_LABEL}</span>
              <span className="text-caption text-ink-muted">{PRUNE_SENTENCE}</span>
            </span>
            <Switch on={status.keepDays !== null} label={PRUNE_LABEL} disabled={busy} onChange={(on) => onKeep(on ? KEEP_DAYS_WHEN_ON : null)} />
          </div>
          {status.keepDays !== null && (
            <span className="max-w-xs">
              <TextField
                key={`keep-${status.keepDays}`}
                label={KEEP_DAYS_LABEL}
                type="number"
                min={SCREENSHOT_KEEP_DAYS.min}
                max={SCREENSHOT_KEEP_DAYS.max}
                step={1}
                defaultValue={String(status.keepDays)}
                disabled={busy}
                hint={`Today counts as one. Older day folders are deleted whole, at start and once a day.`}
                onCommit={(raw, box) => {
                  const days = parseKeepDays(raw);
                  if (days === null) { box.value = String(status.keepDays); return; }
                  if (days !== status.keepDays) onKeep(days);
                }}
              />
            </span>
          )}
          {error && <p role="alert" className="text-caption text-action">{error}</p>}
        </>
      )}
    </Card>
  );
}

export function ScreenshotsPanel() {
  const [status, setStatus] = useState<ScreenshotsStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dataDir = useSettings((s) => s.snapshot?.settings.dataDir ?? null);
  const show: ShowPath = (p) => displayPath(p, { dataDir });

  const read = useCallback((signal?: AbortSignal) => {
    getScreenshots(signal).then((s) => {
      setStatus(s);
      setFailed(false);
      // The panel shows the notice line, so the first-shot notice has been seen.
      if (s.noticeDue) void markScreenshotNoticeSeen().catch(() => undefined);
    }, () => { if (!signal?.aborted) setFailed(true); });
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    read(abort.signal);
    return () => abort.abort();
  }, [read]);

  const run = async (change: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await change();
      setStatus(await getScreenshots());
    } catch (err) {
      setError(err instanceof Error ? err.message : SCREENSHOTS_FAILED);
    }
    setBusy(false);
  };

  return (
    <ScreenshotsCard
      status={status} failed={failed} busy={busy} error={error} show={show}
      onReveal={() => void run(revealScreenshots)}
      onKeep={(keepDays) => void run(() => setKeepDays(keepDays))}
      onWidth={(width) => void run(() => setLookWidth(width))}
    />
  );
}
