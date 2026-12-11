/**
 * A companion package installed without its model is a named fault (2026-11-02: the desktop payload shipped the
 * dragon's card without its gitignored prop.glb, the species list came back empty and the studio spun forever).
 * At boot the daemon logs ONE `[load] error` line per such package, with the code shared with the bundle script
 * (`scripts/build/bundleCompanions.mjs`), and notes it in the avatar diagnostics ring. Names and the code only: no paths.
 */
import type { MissingModel } from '@nakama/contracts/species';

export const MISSING_MODEL_CODE = 'NAK-LOAD-001';
/** The diagnostics ring's kind for a load fault the daemon finds itself. */
const LOAD_ERROR_KIND = 'loadError';
const UNREADABLE = '[load] error the companion library could not be read';

interface MissingModelReportDeps {
  list: () => Promise<MissingModel[]>;
  log: { error(obj: object, msg: string): void };
  note: (kind: string, detail: Record<string, unknown>) => void;
}

export const missingModelLine = (m: MissingModel): string => `[load] error ${MISSING_MODEL_CODE} companion ${m.propId} has no model file`;

/** Reports every companion package without its model; returns them. A library that cannot be read is one line, never a throw. */
export async function reportMissingModels(deps: MissingModelReportDeps): Promise<MissingModel[]> {
  let missing: MissingModel[];
  try {
    missing = await deps.list();
  } catch {
    deps.log.error({ code: MISSING_MODEL_CODE }, UNREADABLE);
    return [];
  }
  for (const m of missing) {
    const message = missingModelLine(m);
    deps.log.error({ code: MISSING_MODEL_CODE, propId: m.propId }, message);
    deps.note(LOAD_ERROR_KIND, { code: MISSING_MODEL_CODE, propId: m.propId, message });
  }
  return missing;
}
