/**
 * The streamer's behaviour tuning, from the Companion Studio's Movement section: per stream
 * event, whether the companion reacts and its cooldown; and Idle's lap and rest
 * timings. The app writes these; the engine reads them from the `companionPrefs` command, as it reads the energy.
 *
 * Unset is the engine's own data (the species package's behaviour block holds the cooldowns and Idle's ~60 s lap and ~300 s rest), so the
 * defaults here are "on" and null: a settings value overrides only when set. Pure.
 */

import { ASSIGNED_DANCES, COMPANION_EVENTS, EVENT_DANCES, isEventDance, type CompanionEvent, type CompanionEvents, type CompanionEventsPatch, type CompanionIdle, type CompanionIdlePatch, EVENT_COOLDOWN_SECONDS, IDLE_SECONDS, isObj, normalizeCompanionEvents, normalizeCompanionIdle, within } from '@nakama/contracts/settings';
export { COMPANION_EVENTS, DEFAULT_COMPANION_EVENTS, DEFAULT_COMPANION_IDLE, EVENT_COOLDOWN_SECONDS, EVENT_DANCES, FIRST_CHATTER_DANCE, freshEvents, IDLE_SECONDS, normalizeCompanionEvents, normalizeCompanionIdle } from '@nakama/contracts/settings';

const isEvent = (v: string): v is CompanionEvent => (COMPANION_EVENTS as readonly string[]).includes(v);

function invalid(message: string): Error {
  return Object.assign(new Error(message), { statusCode: 400 });
}

/** Apply a patch: one field of one event at a time is fine; anything out of shape is a 400. A dance is accepted only on
 *  an event that is assigned one (the First-time chatter alert), and only one of the renderer's own reactions. */
export function patchCompanionEvents(current: CompanionEvents, patch: CompanionEventsPatch): CompanionEvents {
  if (!isObj(patch)) throw invalid('events must be an object of event reactions');
  const next = normalizeCompanionEvents(current);
  for (const [key, value] of Object.entries(patch)) {
    if (!isEvent(key)) throw invalid(`events.${key} is not an event (${COMPANION_EVENTS.join(', ')})`);
    if (!isObj(value)) throw invalid(`events.${key} must be an object`);
    if (value.enabled !== undefined) {
      if (typeof value.enabled !== 'boolean') throw invalid(`events.${key}.enabled must be true or false`);
      next[key].enabled = value.enabled;
    }
    if (value.cooldownSeconds !== undefined) {
      if (value.cooldownSeconds !== null && !within(value.cooldownSeconds, EVENT_COOLDOWN_SECONDS)) {
        throw invalid(`events.${key}.cooldownSeconds must be ${EVENT_COOLDOWN_SECONDS.min}-${EVENT_COOLDOWN_SECONDS.max} seconds or null`);
      }
      next[key].cooldownSeconds = value.cooldownSeconds;
    }
    if (value.dance !== undefined) {
      if (!ASSIGNED_DANCES[key]) throw invalid(`events.${key} plays its own reaction: it is assigned no dance`);
      if (!isEventDance(value.dance)) throw invalid(`events.${key}.dance must be one of ${EVENT_DANCES.join(', ')}`);
      next[key].dance = value.dance;
    }
  }
  return next;
}

export function patchCompanionIdle(current: CompanionIdle, patch: CompanionIdlePatch): CompanionIdle {
  if (!isObj(patch)) throw invalid('idle must be an object');
  const next = normalizeCompanionIdle(current);
  for (const key of ['lapSeconds', 'restSeconds'] as const) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value !== null && !within(value, IDLE_SECONDS)) throw invalid(`idle.${key} must be ${IDLE_SECONDS.min}-${IDLE_SECONDS.max} seconds or null`);
    next[key] = value;
  }
  return next;
}
