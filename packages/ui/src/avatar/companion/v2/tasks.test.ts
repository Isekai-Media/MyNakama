// The Tasks layer on the fox: the real roads and the real fade, with made-up set labels on clips the fox already has.
// The shipped fox package is not edited. A package with no Tasks set ignores the command.
import { describe, expect, it } from 'vitest';
import type { ClipSet, CompanionManifest } from '@nakama/contracts/companion';
import { V2Engine } from './engine.ts';
import { baseSetTour } from './baseSet.ts';
import { foxClips, foxSkeleton } from './testkit.ts';
import { taskPace } from './tasks.ts';

const run = (e: V2Engine, seconds: number, each?: () => void) => {
  for (let i = 0; i < seconds * 60; i++) { e.update(1 / 60); each?.(); }
};

const TASKS: ReadonlyArray<readonly [string, ClipSet]> = [
  ['sit', 'working'], ['lie', 'working'],
  ['sleep', 'presenting'], ['dance', 'presenting'],
  ['trot', 'waiting'], ['prance', 'waiting'],
  ['look', 'done'], ['shake', 'done'],
  ['head_tilt', 'failed'], ['play_bow', 'failed'],
];

async function tasked(): Promise<V2Engine> {
  const { man, clips } = await foxClips();
  const copy = structuredClone(man) as CompanionManifest;
  for (const [name, set] of TASKS) {
    const c = copy.clips.find((x) => x.name === name);
    if (!c) throw new Error(`fox has no ${name}`);
    c.set = set;
  }
  return new V2Engine(copy, clips, await foxSkeleton());
}

const until = (e: V2Engine, clip: string, seconds = 8) => {
  for (let i = 0; i < seconds * 60 && e.state.clip !== clip; i++) e.update(1 / 60);
};

describe('a package with no Tasks set', () => {
  it('ignores the command and keeps the life it had', async () => {
    const { man, clips } = await foxClips();
    const e = new V2Engine(man, clips, await foxSkeleton());
    expect(e.setTask('working')).toEqual({ ok: false, reason: 'no-task-set' });
    expect(e.setTask(null)).toEqual({ ok: false, reason: 'no-task-set' });
    expect(e.task).toBeNull();
    expect(e.holding).toBe(false);
    expect(e.state.clip).toBe(man.base);
  });
});

describe('the task layer over the energy', () => {
  it('does not draw a Tasks clip into the energy day', async () => {
    const { man } = await foxClips();
    const copy = structuredClone(man) as CompanionManifest;
    for (const [name, set] of TASKS) copy.clips.find((c) => c.name === name)!.set = set;
    const used = new Set(baseSetTour(copy, 'hyper', 'everywhere', () => 0.3).map((s) => s[0]));
    for (const [name] of TASKS) expect(used.has(name), name).toBe(false);
    expect(used.size).toBeGreaterThan(0);
  });

  it('starts mid-clip through the existing road, and the energy stays', async () => {
    const e = await tasked();
    e.play('lie');
    until(e, 'lie');
    expect(e.state.clip).toBe('lie');
    const mid = e.body.animator.action!.time;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(e.clipSeconds('lie')! - 0.5);
    const ans = e.setTask('presenting');
    expect(ans.ok).toBe(true);
    expect(e.task).toBe('presenting');
    expect(e.energy).toBe('calm');
    expect(e.state.clip).not.toBe('lie');
    if (ans.ok && ans.clip) until(e, ans.clip);
    expect(e.state.clip).toBe(ans.ok ? ans.clip : '');
    expect(e.holding).toBe(true);
  });

  it('never plays the same variation twice in a row', async () => {
    const e = await tasked();
    const a = e.setTask('working');
    const b = e.setTask('working');
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(b.clip).not.toBe(a.clip);
  });

  it('plays a one-shot once, then the energy life, and the energy is the one in force', async () => {
    const e = await tasked();
    e.setEnergy('hyper');
    const ans = e.setTask('done');
    expect(ans.ok).toBe(true);
    const clip = ans.ok ? ans.clip : null;
    let saw = false;
    for (let i = 0; i < 12 * 60 && e.task !== null; i++) {
      e.update(1 / 60);
      if (e.state.clip === clip) saw = true;
    }
    expect(saw).toBe(true);
    expect(e.task).toBeNull();
    expect(e.energy).toBe('hyper');
    expect(e.holding).toBe(false);
  });

  it('clearing the layer returns to the energy life', async () => {
    const e = await tasked();
    e.setEnergy('lively');
    expect(e.setTask('waiting').ok).toBe(true);
    expect(e.task).toBe('waiting');
    expect(e.setTask(null)).toEqual({ ok: true, task: null, clip: null });
    expect(e.task).toBeNull();
    expect(e.energy).toBe('lively');
    expect(e.holding).toBe(false);
  });

  it('the energy changes the task clip\'s rate and not which task is showing', async () => {
    const e = await tasked();
    e.setEnergy('lively');
    const ans = e.setTask('working');
    expect(ans.ok).toBe(true);
    const clip = ans.ok ? ans.clip! : '';
    until(e, clip);
    run(e, 0.4);
    expect(e.state.clip).toBe(clip);
    expect(e.body.animator.action!.getEffectiveTimeScale()).toBeCloseTo(taskPace('lively'), 2);
    e.setEnergy('hyper');
    expect(e.task).toBe('working');
    expect(e.state.clip).toBe(clip);
    run(e, 0.2);
    expect(e.body.animator.action!.getEffectiveTimeScale()).toBeCloseTo(taskPace('hyper'), 2);
  });

  it('an alert in progress keeps the command from cutting in', async () => {
    const e = await tasked();
    expect(e.alert('follow').outcome).toBe('playing');
    expect(e.setTask('working')).toEqual({ ok: false, reason: 'reacting' });
    expect(e.task).toBeNull();
  });
});
