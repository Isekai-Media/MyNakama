import { useEffect, useState } from 'react';
import { getCompanionLoad, reportCompanionLoad, type CompanionLoadRecord } from '../../api/species.ts';

/**
 * The companion-load record: read when the companion in use changes, and told each
 * load's end (`verdict`, companionSwitch.ts `loadVerdict`) once per companion, load attempt and word. The answer to a
 * report is the record as it now stands. A daemon that cannot be reached leaves the last record read; the overlay's way
 * back still goes to another installed companion.
 */
export function useLoadRecord(chosen: string | null, verdict: 'ok' | 'failed' | null, attempt: number): CompanionLoadRecord | null {
  const [record, setRecord] = useState<CompanionLoadRecord | null>(null);
  // Which report went out last (a holder, so a StrictMode re-run does not send it twice).
  const [told] = useState(() => ({ key: '' }));
  useEffect(() => {
    const ask = new AbortController();
    getCompanionLoad(ask.signal).then(setRecord, () => undefined);
    return () => ask.abort();
  }, [chosen]);
  useEffect(() => {
    if (!chosen || !verdict) return;
    const key = `${chosen}|${attempt}|${verdict}`;
    if (told.key === key) return;
    told.key = key;
    reportCompanionLoad(chosen, verdict === 'ok').then(setRecord, () => undefined);
  }, [chosen, verdict, attempt, told]);
  return record;
}
