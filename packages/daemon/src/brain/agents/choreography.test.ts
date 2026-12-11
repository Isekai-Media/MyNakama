/** The choreographer's slot: a typed behaviour script the engine's director can play, a store, and a rule stub. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BEHAVIOUR_INTENTS, RuleChoreographer, ScriptStore, validateScript } from './choreography.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-choreo-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('the script contract', () => {
  it('a script is moods and clip intents with timing; a bad one says every error', () => {
    const good = { version: 1, id: 's1', createdAt: '2026-10-16T08:00:00.000Z', source: 'rules', steps: [{ atSeconds: 0, mood: 'calm', intent: 'settle', holdSeconds: 20 }] };
    expect(validateScript(good)).toEqual([]);
    const bad = { version: 2, id: '', steps: [{ atSeconds: -1, intent: 'teleport' }] };
    const errors = validateScript(bad).join(' ');
    expect(errors).toMatch(/version/);
    expect(errors).toMatch(/id/);
    expect(errors).toMatch(/atSeconds/);
    expect(errors).toMatch(/intent/);
  });

  it('intents are species-free behaviour words the director maps to clips', () => {
    expect(BEHAVIOUR_INTENTS).toContain('settle');
    for (const i of BEHAVIOUR_INTENTS) expect(i).not.toMatch(/dragon|d3|wing/);
  });
});

describe('the rule stub and the store', () => {
  it('composes a valid script for the time of day, with no model call', () => {
    const morning = new RuleChoreographer().compose(new Date(2026, 9, 16, 8, 0));
    const night = new RuleChoreographer().compose(new Date(2026, 9, 16, 23, 30));
    expect(validateScript(morning)).toEqual([]);
    expect(morning.source).toBe('rules');
    expect(morning.steps[0]!.mood).toBe('bright');
    expect(night.steps.some((s) => s.intent === 'sleep')).toBe(true);
  });

  it('stores scripts as plain JSON files and reads the latest back', async () => {
    const store = new ScriptStore(dir);
    const a = new RuleChoreographer().compose(new Date(2026, 9, 16, 8, 0));
    const b = new RuleChoreographer().compose(new Date(2026, 9, 16, 23, 0));
    await store.save(a);
    await store.save(b);
    expect((await readdir(join(dir, 'choreography'))).sort()).toEqual([`${a.id}.json`, `${b.id}.json`].sort());
    expect((await store.latest())?.id).toBe(b.id);
  });

  it('refuses to store an invalid script', async () => {
    await expect(new ScriptStore(dir).save({ version: 1, id: '../x', createdAt: 'x', source: 'rules', steps: [] } as never)).rejects.toThrow();
  });
});
