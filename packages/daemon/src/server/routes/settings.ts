import type { FastifyInstance } from 'fastify';
import type { SettingsStore, SettingsPatch } from '../../settings/store.js';
import type { ChatDispatcher } from '../../stream/chat/dispatcher.js';
import type { SbConnectionState } from '../../stream/streamerBot/client.js';
import type { EventBus } from '../../core/eventBus.js';
import { normalizeChatOverlay } from '../../settings/chatOverlay.js';
import { normalizeChatWindow } from '../../settings/chatWindow.js';
import { publicSettings } from '../../settings/publicSettings.js';
import { ANY_ENERGY, normalizeCompanionPrefs, resolveEnergy, type SessionEnergyName } from '../../settings/companionPrefs.js';
import { normalizeProfile } from '../../settings/profile.js';
import type { SessionEnergy } from '../../settings/sessionEnergy.js';
import type { SessionDistance } from '../../settings/sessionDistance.js';
import type { SessionRange } from '../../settings/sessionRange.js';
import type { CompanionLive } from '@nakama/contracts/settings';
import type { CompanionReach } from '@nakama/contracts/companionReach';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';

/** Settings include variable-length bot-name lists; preserve the previous save allowance. */
const SETTINGS_BODY_LIMIT_BYTES = 1024 * 1024;

export interface SettingsRouteDeps {
  bus: EventBus;
  settings: SettingsStore;
  dispatcher: ChatDispatcher;
  /** Push new connection settings into the live SB client (reconnects if changed). */
  applySbConnection: (cfg: { url: string; password: string; reconnectIntervalMs: number }) => void;
  sbState: () => SbConnectionState;
  /** The session's energy: a save or a reset of the saved energy gives the word back to it, and every page is told
   *  the energy in force (`companion.live`, and `live` in the snapshot). Absent: nothing to give back, live null. */
  sessionEnergy?: Pick<SessionEnergy, 'set' | 'current' | 'onChange'>;
  /** Ask the body for an energy through its one energy door (B3: the Studio's Any). It is in force when the renderer
   *  takes it (`SessionEnergy.follow`). Absent: no body door, and `any` is never sent. */
  bodyEnergy?: (name: SessionEnergyName) => void;
  /** The distance the body is at (the distance axis): live only, never saved; read into `live.distance` and pushed on
   *  `companion.live` beside the energy. Absent: no body, no level. */
  sessionDistance?: Pick<SessionDistance, 'current' | 'onChange'>;
  /** The range in force: the brain's session range, else the saved one, clamped to the companion.
   *  A save or a reset of the saved range gives the word back to it. Absent: no live range. */
  sessionRange?: Pick<SessionRange, 'set' | 'current' | 'onChange'>;
  /** What the companion in use can reach (ranges, energies, distances), and the hook that tells of a change (another
   *  companion chosen, a body connected). Absent: no reach on `live`, and a page offers everything. */
  reach?: { current: () => CompanionReach; onChange: (listener: () => void) => () => void };
  /** The three facts' writer: `ProfileService.setFacts` writes them and reconciles the module set at once.
   *  Absent: no `PUT /api/settings/facts`. */
  facts?: { set: (raw: unknown) => Promise<ProfileSnapshotV2> };
  /** The user: what the companion calls them, and the persona to start with. Absent: no such routes. */
  user?: {
    /** After the name or the facts changed: every persona's brief is written again (personas/claudeMd.ts). */
    changed: () => Promise<void>;
    /** The default persona as resolved now: stored, else the active one, else the first created, else none. */
    defaultPersona: () => Promise<string | null>;
    /** Whether a persona with this id exists. */
    personaExists: (id: string) => Promise<boolean>;
  };
}

const NO_BODY = { level: null, connected: false } as const;

/** What the companion is in right now: every live axis, always together, so one event never wipes the other. */
function liveNow(deps: SettingsRouteDeps): CompanionLive {
  return {
    energy: deps.sessionEnergy?.current() ?? null,
    distance: deps.sessionDistance?.current() ?? { ...NO_BODY },
    ...(deps.sessionRange ? { range: deps.sessionRange.current() } : {}),
    ...(deps.reach ? { reach: deps.reach.current() } : {}),
  };
}

/** Public settings plus live runtime context; credentials remain daemon-only. */
function snapshot(deps: SettingsRouteDeps) {
  const live = liveNow(deps);
  return {
    settings: publicSettings(deps.settings.get(), deps.settings.sbPassword()),
    botUsernames: deps.dispatcher.getBotUsernames(),
    sbState: deps.sbState(),
    live,
  };
}

export async function settingsRoutes(app: FastifyInstance, deps: SettingsRouteDeps): Promise<void> {
  // The one live path (energy display syncs): the session's energy, set only on a renderer's own "accepted", reaches
  // every page on /ws. A brain command never saves the setting; the saved value stays the default a start begins from.
  // The distance rides the same event: each change publishes both axes as they are now.
  const publishLive = (): void => deps.bus.publish({ type: 'companion.live', live: liveNow(deps) });
  const unsubscribes = [deps.sessionEnergy?.onChange(publishLive), deps.sessionDistance?.onChange(publishLive), deps.sessionRange?.onChange(publishLive), deps.reach?.onChange(publishLive)];
  app.addHook('onClose', async () => { for (const off of unsubscribes) off?.(); });

  app.get('/api/settings', async () => snapshot(deps));

  // THE THREE FACTS through the settings API: validated whole (400), streaming now refused without the setup
  // (409 streamer_not_set_up); the module set follows at once and the answer is the profile snapshot with its facts.
  const facts = deps.facts;
  if (facts) {
    app.put<{ Body: unknown }>('/api/settings/facts', async (req, reply) => {
      try {
        const next = await facts.set(req.body);
        await deps.user?.changed();
        return next;
      } catch (err) {
        return sendSettingError(reply, err);
      }
    });
  }

  const user = deps.user;
  if (user) {
    /** What the companion calls the user: a string (cleaned; empty = none) or null. Every persona's brief follows. */
    app.put<{ Body: unknown }>('/api/settings/user-name', async (req, reply) => {
      try {
        await deps.settings.setUserName(fieldOf(req.body, 'userName'));
        await user.changed();
        return snapshot(deps);
      } catch (err) {
        return sendSettingError(reply, err);
      }
    });
    /** The default persona, resolved (the Overview's Start). */
    app.get('/api/settings/default-persona', async () => ({ defaultPersona: await user.defaultPersona() }));
    /** Store the default persona: an existing persona's id, or null to fall back to the active, then the first. */
    app.put<{ Body: unknown }>('/api/settings/default-persona', async (req, reply) => {
      const raw = fieldOf(req.body, 'defaultPersona');
      try {
        if (typeof raw === 'string' && !(await user.personaExists(raw))) {
          return reply.status(404).send({ error: 'unknown_persona', message: 'no persona has that id' });
        }
        await deps.settings.setDefaultPersona(raw);
        return { defaultPersona: await user.defaultPersona() };
      } catch (err) {
        return sendSettingError(reply, err);
      }
    });
  }

  /** Settings → Reset: the five back to their defaults; memories are never touched here. */
  app.post('/api/settings/companion/reset', async () => {
    const next = await deps.settings.resetCompanionPrefs();
    deps.sessionEnergy?.set(null);
    deps.sessionRange?.set(null);
    deps.bus.publish({ type: 'companion.prefs', prefs: normalizeCompanionPrefs(next.companion) });
    return { ...snapshot(deps), memoriesKept: true };
  });

  app.put<{ Body: SettingsPatch }>('/api/settings', { bodyLimit: SETTINGS_BODY_LIMIT_BYTES }, async (req, reply) => {
    const body = req.body ?? {};
    if (typeof body !== 'object') {
      return reply.status(400).send({ error: 'invalid', message: 'body must be an object' });
    }
    // The energy "any" (B3) is the session's, never saved: it is taken off the patch here and asked of the body.
    const { patch, any } = takeAny(body);
    // A level told while "any" is in force ends it in the body too: the renderer keeps picking on a prefs that only
    // repeats the level it was last told, so the energy door carries the told level (the default's, for null).
    const endsAny = !any && deps.sessionEnergy?.current() === ANY_ENERGY && hasEnergy(patch.companion);
    const next = await deps.settings.update(patch);
    if (any) deps.bodyEnergy?.(ANY_ENERGY);
    if (endsAny) deps.bodyEnergy?.(resolveEnergy(normalizeCompanionPrefs(next.companion).energy, normalizeProfile(next.profile)));
    if (patch.chatOverlay !== undefined) {
      deps.bus.publish({ type: 'chat.overlay.settings', settings: normalizeChatOverlay(next.chatOverlay) });
    }
    if (patch.chatWindow !== undefined) {
      deps.bus.publish({ type: 'chat.window.settings', settings: normalizeChatWindow(next.chatWindow) });
    }

    // Live-apply side effects — no daemon restart needed.
    if (patch.streamerBot) {
      if (patch.streamerBot.botUsernames) {
        deps.dispatcher.setBotUsernames(next.streamerBot.botUsernames);
      }
      // Reconnect only if a connection field actually changed (no-op otherwise).
      deps.applySbConnection({
        url: next.streamerBot.url,
        password: deps.settings.sbPassword().value(),
        reconnectIntervalMs: next.streamerBot.reconnectIntervalMs,
      });
    }
    if (patch.companion !== undefined) {
      // The Settings control's word on the energy is the saved value, also when it is the one already saved: the
      // session's energy (a spoken request) steps back before anyone is told of the change.
      if (patch.companion && typeof patch.companion === 'object' && 'energy' in patch.companion) deps.sessionEnergy?.set(null);
      // The same for the range: a save of it is the saved value in force again (clamped to the companion).
      if (patch.companion && typeof patch.companion === 'object' && 'range' in patch.companion) deps.sessionRange?.set(null);
      deps.bus.publish({ type: 'companion.prefs', prefs: normalizeCompanionPrefs(next.companion) });
    }
    // defaultCooldowns needs no live action — new personas read it on create.

    return snapshot(deps);
  });
}

/** One field of a JSON object body; anything else reads as a value the store's reader refuses (400). */
function fieldOf(body: unknown, key: string): unknown {
  return body && typeof body === 'object' && !Array.isArray(body) && key in body ? (body as Record<string, unknown>)[key] : undefined;
}

/** A store reader's refusal (`statusCode` 400 or 409, an optional `code`) as the answer; anything else is rethrown. */
function sendSettingError(reply: import('fastify').FastifyReply, err: unknown): unknown {
  const e = err as { statusCode?: unknown; code?: unknown; message?: unknown };
  if (e && (e.statusCode === 400 || e.statusCode === 409)) {
    return reply.status(e.statusCode).send({ error: typeof e.code === 'string' ? e.code : 'invalid', message: String(e.message ?? 'invalid') });
  }
  throw err;
}

/** The patch with the energy "any" taken off (it is never saved), and whether it asked for it. A companion patch left
 *  empty is dropped, so a save of "any" alone saves and publishes nothing. */
function takeAny(body: SettingsPatch): { patch: SettingsPatch; any: boolean } {
  const companion = body.companion as Record<string, unknown> | undefined;
  if (!companion || typeof companion !== 'object' || companion.energy !== ANY_ENERGY) return { patch: body, any: false };
  const { energy: _any, ...rest } = companion;
  const { companion: _all, ...others } = body;
  return { patch: Object.keys(rest).length ? { ...others, companion: rest as SettingsPatch['companion'] } : others, any: true };
}

/** A companion patch that tells the energy (a level, or null for the profile's). */
const hasEnergy = (companion: unknown): boolean => !!companion && typeof companion === 'object' && 'energy' in companion;
