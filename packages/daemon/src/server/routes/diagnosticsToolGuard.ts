/**
 * The tool guard's counts over HTTP: `GET /api/diagnostics/tool-guard` serves what the ledger holds while the
 * daemon runs (diagnostics/toolGuard.ts). The same snapshot is on disk in `<dataDir>/diagnostics/tool-guard.json`
 * for a seat with no daemon to ask. Counts, roles and tool names only.
 */
import type { FastifyInstance } from 'fastify';
import type { ToolGuardLedger } from '../../diagnostics/toolGuard.js';

interface DiagnosticsToolGuardRouteDeps {
  ledger: ToolGuardLedger;
}

export async function diagnosticsToolGuardRoutes(app: FastifyInstance, deps: DiagnosticsToolGuardRouteDeps): Promise<void> {
  app.get('/api/diagnostics/tool-guard', async () => deps.ledger.snapshot());
}
