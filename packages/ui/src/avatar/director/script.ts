/**
 * The BehaviourScript as the engine reads it (`@nakama/contracts/agents` owns its shape and its lists): written ahead of
 * time by the choreographer (rules today, a model later), never per frame; steps of a mood and a species-free intent
 * with timing. The engine's director maps each intent to the companion's clips and postures (behaviour.director.intents).
 */
import { BEHAVIOUR_INTENTS, BEHAVIOUR_MOODS, SCRIPT_VERSION } from '@nakama/contracts/agents';

const SCRIPT_ID = /^[a-z0-9][a-z0-9-]*$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Every error, the daemon's rules (a model-written script is refused with all its reasons). */
export function validateScript(raw: unknown): string[] {
  if (!isObj(raw)) return ['a script must be an object'];
  const errors: string[] = [];
  if (raw.version !== SCRIPT_VERSION) errors.push(`version must be ${SCRIPT_VERSION}`);
  if (typeof raw.id !== 'string' || !SCRIPT_ID.test(raw.id)) errors.push('id must be a plain lowercase name');
  if (typeof raw.createdAt !== 'string' || Number.isNaN(Date.parse(raw.createdAt))) errors.push('createdAt must be an ISO time');
  if (raw.source !== 'rules' && raw.source !== 'model') errors.push('source must be rules or model');
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) { errors.push('steps must be a non-empty list'); return errors; }
  let last = -1;
  raw.steps.forEach((s, i) => {
    if (!isObj(s)) { errors.push(`steps[${i}] must be an object`); return; }
    if (!num(s.atSeconds) || s.atSeconds < 0 || s.atSeconds < last) errors.push(`steps[${i}].atSeconds must be >= 0 and in order`);
    else last = s.atSeconds;
    if (!(BEHAVIOUR_INTENTS as readonly unknown[]).includes(s.intent)) errors.push(`steps[${i}].intent must be one of ${BEHAVIOUR_INTENTS.join(', ')}`);
    if (s.mood !== undefined && !(BEHAVIOUR_MOODS as readonly unknown[]).includes(s.mood)) errors.push(`steps[${i}].mood must be one of ${BEHAVIOUR_MOODS.join(', ')}`);
    if (s.holdSeconds !== undefined && (!num(s.holdSeconds) || s.holdSeconds <= 0)) errors.push(`steps[${i}].holdSeconds must be > 0`);
  });
  return errors;
}
