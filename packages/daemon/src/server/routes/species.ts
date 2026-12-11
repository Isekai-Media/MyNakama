import type { FastifyInstance } from 'fastify';
import type { EventBus } from '../../core/eventBus.js';
import type { SettingsStore } from '../../settings/store.js';
import { normalizeCompanionPrefs } from '../../settings/companionPrefs.js';
import { MISSING_CHOICE_IDS, companionDetail, listCompanions, resolveChosen } from '../../avatar/species/companions.js';
import { CompanionLoadFile, startFallback, wayBackFrom, type CompanionLoadRecord, type CompanionLoadView } from '../../settings/companionLoad.js';
import { logger } from '../../core/logger.js';
import { libraryPackageFiles, type PackageFiles } from '../../avatar/species/packageFiles.js';
import type { SpeciesSnapshot } from '@nakama/contracts/species';
import { SPELLBOOK_ROUTE } from '@nakama/contracts/spellbook';
import { SPELL_SURFACE, buildSpellbook } from '../../brain/spellbook.js';

export interface SpeciesRouteDeps {
  settings: SettingsStore;
  bus: EventBus;
  /** The companion folders' files (the index, each manifest, its model's size); the library by default. */
  files?: Pick<PackageFiles, 'json' | 'size'>;
  /** The seats locked now by their connector's health (`plugins/connectors/health.ts` `locks()`); none when absent. */
  locks?: () => Readonly<Record<string, string>>;
  /** Which companion last loaded and which last failed (settings/companionLoad.ts); the data dir's file by default. */
  loads?: CompanionLoadFile;
}

/** The installed companions and the one in use (the Companion Studio's picker, Settings → Companion, the first run,
 *  the overlay): the manifest v2 companions of `companions/index.json`, read on every call. Since port S10, Part A,
 *  no prop folder is read, so the old species package is not listed, has no page and cannot be chosen. */
export async function speciesRoutes(app: FastifyInstance, deps: SpeciesRouteDeps): Promise<void> {
  const files = deps.files ?? libraryPackageFiles();
  // No data dir (a settings stub; a real start always has one): the record is kept in memory, never a file in the cwd.
  const loads = deps.loads ?? (await CompanionLoadFile.open(deps.settings.get().dataDir));
  // The start: a companion whose last load failed is not opened on again. This run uses
  // the last one that loaded (or the dragon) in its place; the saved pick on disk is left as the user wrote it. It is a
  // safeguard, never a gate: if it cannot run, the saved pick stands and the routes still register (round 3).
  try {
    const species = (await listCompanions(files)).installed.map((c) => c.info);
    const inUse = resolveChosen(deps.settings.companionInUse(), species)?.id ?? null;
    const start = startFallback(inUse, loads.get(), species.map((s) => s.id), MISSING_CHOICE_IDS);
    if (start) {
      deps.settings.startOn(start);
      logger.info({ saved: inUse, using: start }, 'the saved companion failed to load last time; opening on the last companion that loaded');
    }
  } catch (err) {
    logger.warn({ err: String(err) }, 'the start check for a failed companion load could not run; the saved companion stands');
  }
  const snapshot = async (): Promise<SpeciesSnapshot> => {
    const { installed, missing } = await listCompanions(files);
    const species = installed.map((c) => c.info);
    // A saved id that is no longer installed (the old package's `d3`) is no choice: the default, never an error.
    return { species, chosen: resolveChosen(deps.settings.companionInUse(), species)?.id ?? null, missing };
  };

  app.get('/api/species', snapshot);

  // One companion's page (the Companion Studio): its movements and model, from its manifest.
  app.get<{ Params: { id: string } }>('/api/species/:id', async (req, reply) => {
    const companion = (await listCompanions(files)).installed.find((c) => c.info.id === req.params.id);
    if (!companion) return reply.status(404).send({ error: 'unknown_species', message: 'no installed companion has this id' });
    return companionDetail(companion);
  });

  // The selected companion's Spellbook: built on every call from its installed manifest and
  // the skill book, never stored, so it cannot drift from the code. 404 when no companion is installed.
  app.get(SPELLBOOK_ROUTE, async (_req, reply) => {
    const { installed } = await listCompanions(files);
    const chosen = resolveChosen(deps.settings.companionInUse(), installed.map((c) => c.info));
    const companion = chosen && installed.find((c) => c.info.id === chosen.id);
    if (!companion) return reply.status(404).send({ error: 'no_companion', message: 'no companion is installed' });
    return buildSpellbook(companion.manifest, { ...SPELL_SURFACE, locks: deps.locks?.() ?? {} });
  });

  // Which companion last loaded and which last failed, and where the way back from the one in use goes: the Companion
  // Studio's loading overlay offers it.
  const loadView = async (record: CompanionLoadRecord): Promise<CompanionLoadView> => {
    const species = (await listCompanions(files)).installed.map((c) => c.info);
    const inUse = resolveChosen(deps.settings.companionInUse(), species)?.id ?? null;
    return { ...record, wayBack: wayBackFrom(inUse, record, species.map((s) => s.id), MISSING_CHOICE_IDS) };
  };
  app.get('/api/species/load', async () => loadView(loads.get()));

  // The Companion Studio reports each staged load's end: { id, ok }. Only an installed companion's, never the saved pick.
  app.post<{ Body: unknown }>('/api/species/load', async (req, reply) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as { id?: unknown; ok?: unknown }) : {};
    const { installed } = await listCompanions(files);
    if (typeof body.id !== 'string' || typeof body.ok !== 'boolean' || !installed.some((c) => c.info.id === body.id)) {
      return reply.status(400).send({ error: 'bad_load_report', message: 'a load report is { id, ok } for an installed companion' });
    }
    const record = await loads.report(body.id, body.ok);
    if (!body.ok) logger.info({ companion: body.id }, 'a companion load failed; the next start opens on the last companion that loaded');
    return loadView(record);
  });

  app.put<{ Body: unknown }>('/api/species', async (req, reply) => {
    const id = req.body && typeof req.body === 'object' ? (req.body as { id?: unknown }).id : undefined;
    const { installed } = await listCompanions(files);
    if (typeof id !== 'string' || !installed.some((c) => c.info.id === id)) {
      return reply.status(400).send({ error: 'unknown_species', message: 'choose one of the installed species' });
    }
    const next = await deps.settings.chooseSpecies(id);
    deps.bus.publish({ type: 'companion.prefs', prefs: normalizeCompanionPrefs(next.companion) });
    return snapshot();
  });
}
