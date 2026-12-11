/**
 * The choreographer's slot: behaviour scripts written ahead of time (never per frame) that the
 * engine's director plays. A script is a list of steps, each a mood and a clip INTENT (a
 * species-free behaviour word the director maps to the companion's clips) with timing. This
 * module holds the file store and a rule-based stub (the script's types are in `@nakama/contracts/agents`); a
 * model-backed choreographer can write through the same store.
 */
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '../../core/atomicWrite.js';
import { BEHAVIOUR_INTENTS, BEHAVIOUR_MOODS, type BehaviourScript, type BehaviourStep, SCRIPT_VERSION } from '@nakama/contracts/agents';
export { BEHAVIOUR_INTENTS, type BehaviourScript, type BehaviourStep, SCRIPT_VERSION } from '@nakama/contracts/agents';

const CHOREOGRAPHY_DIR = 'choreography';

const SCRIPT_ID = /^[a-z0-9][a-z0-9-]*$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Every error, so a bad script (model-written later) is refused with all its reasons. */
export function validateScript(raw: unknown): string[] {
  if (!isObj(raw)) return ['a script must be an object'];
  const errors: string[] = [];
  if (raw.version !== SCRIPT_VERSION) errors.push(`version must be ${SCRIPT_VERSION}`);
  if (typeof raw.id !== 'string' || !SCRIPT_ID.test(raw.id)) errors.push('id must be a plain lowercase name');
  if (typeof raw.createdAt !== 'string' || Number.isNaN(Date.parse(raw.createdAt))) errors.push('createdAt must be an ISO time');
  if (raw.source !== 'rules' && raw.source !== 'model') errors.push('source must be rules or model');
  if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
    errors.push('steps must be a non-empty list');
    return errors;
  }
  let last = -1;
  raw.steps.forEach((s, i) => {
    if (!isObj(s)) return errors.push(`steps[${i}] must be an object`);
    if (!num(s.atSeconds) || s.atSeconds < 0 || s.atSeconds < last) errors.push(`steps[${i}].atSeconds must be >= 0 and in order`);
    else last = s.atSeconds;
    if (!(BEHAVIOUR_INTENTS as readonly unknown[]).includes(s.intent)) errors.push(`steps[${i}].intent must be one of ${BEHAVIOUR_INTENTS.join(', ')}`);
    if (s.mood !== undefined && !(BEHAVIOUR_MOODS as readonly unknown[]).includes(s.mood)) errors.push(`steps[${i}].mood must be one of ${BEHAVIOUR_MOODS.join(', ')}`);
    if (s.holdSeconds !== undefined && (!num(s.holdSeconds) || s.holdSeconds <= 0)) errors.push(`steps[${i}].holdSeconds must be > 0`);
    return undefined;
  });
  return errors;
}

const MORNING_FROM = 6, DAY_FROM = 11, EVENING_FROM = 18, NIGHT_FROM = 22;
const pad = (n: number) => String(n).padStart(2, '0');

/** The stub: a script for the time of day, from rules (no model call). */
export class RuleChoreographer {
  compose(now: Date): BehaviourScript {
    const h = now.getHours();
    const id = `rules-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(h)}${pad(now.getMinutes())}`;
    let steps: BehaviourStep[];
    if (h >= MORNING_FROM && h < DAY_FROM) {
      steps = [
        { atSeconds: 0, mood: 'bright', intent: 'stretch', holdSeconds: 8 },
        { atSeconds: 8, mood: 'bright', intent: 'look_around', holdSeconds: 12 },
        { atSeconds: 20, mood: 'calm', intent: 'settle', holdSeconds: 40 },
      ];
    } else if (h >= DAY_FROM && h < EVENING_FROM) {
      steps = [
        { atSeconds: 0, mood: 'playful', intent: 'play', holdSeconds: 15 },
        { atSeconds: 15, mood: 'calm', intent: 'sit', holdSeconds: 45 },
      ];
    } else if (h >= EVENING_FROM && h < NIGHT_FROM) {
      steps = [
        { atSeconds: 0, mood: 'calm', intent: 'look_around', holdSeconds: 10 },
        { atSeconds: 10, mood: 'calm', intent: 'lie', holdSeconds: 50 },
      ];
    } else {
      steps = [
        { atSeconds: 0, mood: 'sleepy', intent: 'settle', holdSeconds: 15 },
        { atSeconds: 15, mood: 'sleepy', intent: 'lie', holdSeconds: 15 },
        { atSeconds: 30, mood: 'sleepy', intent: 'sleep', holdSeconds: 600 },
      ];
    }
    return { version: SCRIPT_VERSION, id, createdAt: now.toISOString(), source: 'rules', steps };
  }
}

/** Scripts as plain JSON files under `<dataDir>/choreography/`. */
export class ScriptStore {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, CHOREOGRAPHY_DIR);
  }

  async save(script: BehaviourScript): Promise<void> {
    const errors = validateScript(script);
    if (errors.length) throw new Error(`invalid behaviour script: ${errors.join('; ')}`);
    await mkdir(this.dir, { recursive: true });
    await atomicWriteFile(join(this.dir, `${script.id}.json`), JSON.stringify(script, null, 2));
  }

  async list(): Promise<BehaviourScript[]> {
    const files = await readdir(this.dir).catch(() => [] as string[]);
    const out: BehaviourScript[] = [];
    for (const f of files.filter((n) => n.endsWith('.json'))) {
      try {
        const s = JSON.parse(await readFile(join(this.dir, f), 'utf8')) as unknown;
        if (validateScript(s).length === 0) out.push(s as BehaviourScript);
      } catch {
        /* an unreadable file is skipped, never played */
      }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async latest(): Promise<BehaviourScript | null> {
    return (await this.list()).at(-1) ?? null;
  }
}
