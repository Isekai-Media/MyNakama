// The Tasks labels share the clip `set` field with the energy rows. A package with none reads as it always did.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ClipSet } from '@nakama/contracts/companion';
import { readManifest } from './manifestV2.ts';
import { hasTaskSet, pickTaskClip, taskClips, taskLabelReasons, taskWarningLines } from './taskLabels.ts';
import { taskPace } from '../v2/tasks.ts';

const FOX = new URL('../../../../../../library/companions/ground-quadruped/fox/companion.json', import.meta.url);
const fox = (): Record<string, any> => JSON.parse(readFileSync(FOX, 'utf8'));

function tag(raw: Record<string, any>, pairs: ReadonlyArray<readonly [string, ClipSet]>): Record<string, any> {
  const clips = (raw.clips as { name: string; set?: string }[]).map((c) => ({ ...c }));
  for (const [name, set] of pairs) {
    const c = clips.find((x) => x.name === name);
    if (!c) throw new Error(`no clip ${name}`);
    c.set = set;
  }
  return { ...raw, clips };
}

describe('task labels on the manifest', () => {
  it('the shipped fox has no Tasks set and still reads', () => {
    const r = readManifest(fox());
    expect(r.reasons).toEqual([]);
    expect(taskLabelReasons(r.value!.clips)).toEqual([]);
    expect(r.value!.clips.some((c) => c.set === 'working')).toBe(false);
  });

  it('two or three variations under the existing set label read, and a task that is not that shape is not one the engine plays', () => {
    // A set word never refuses the manifest (manifestV2.labels.test.ts). The shape is enforced by what the engine will play.
    const short = tag(fox(), [['sit', 'working'], ['lie', 'working'], ['look', 'done'], ['shake', 'done'], ['head_tilt', 'failed']]);
    const readShort = readManifest(short);
    expect(readShort.reasons).toEqual([]);
    expect(taskLabelReasons(readShort.value!.clips).join('\n')).toContain("'failed' has 1 clip");
    expect(hasTaskSet(readShort.value!.clips)).toBe(true);
    expect(taskClips(readShort.value!.clips, 'failed')).toEqual([]);
    expect(taskClips(readShort.value!.clips, 'working')).toEqual(['sit', 'lie']);
    const good = readManifest(tag(fox(), [
      ['sit', 'working'], ['lie', 'working'], ['sleep', 'working'],
      ['look', 'done'], ['shake', 'done'],
    ]));
    expect(good.reasons).toEqual([]);
    expect(taskLabelReasons(good.value!.clips)).toEqual([]);
    expect(good.value!.clips.filter((c) => c.set === 'working').map((c) => c.name)).toEqual(['sit', 'lie', 'sleep']);
    const swapped = readManifest(tag(fox(), [['look', 'working'], ['shake', 'working']]));
    expect(swapped.reasons).toEqual([]);
    expect(taskLabelReasons(swapped.value!.clips).join('\n')).toContain("'working' clip 'look' is a one-shot");
    expect(hasTaskSet(swapped.value!.clips)).toBe(false);
    expect(taskClips(swapped.value!.clips, 'working')).toEqual([]);
  });
});

describe('a variation, never the same one twice in a row', () => {
  it('a roll that lands on the clip just played draws again from the rest', () => {
    const names = ['a', 'b', 'c'];
    let n = 0;
    const rnd = () => [0, 0][n++] ?? 0;
    expect(pickTaskClip(names, null, rnd)).toBe('a');
    expect(pickTaskClip(names, 'a', rnd)).toBe('b');
  });

  it('with two clips, the next draw is the other one', () => {
    const seen = new Set<string>();
    let last: string | null = null;
    for (let i = 0; i < 12; i++) {
      const n = pickTaskClip(['sit', 'lie'], last, () => (i % 5) / 5);
      if (last) expect(n).not.toBe(last);
      seen.add(n);
      last = n;
    }
    expect(seen).toEqual(new Set(['sit', 'lie']));
  });
});

describe('a bad Tasks set, said once per task', () => {
  it('names a wrong count, a wrong loop, and nothing for a good set or no set', () => {
    const four = readManifest(tag(fox(), [['look', 'done'], ['shake', 'done'], ['head_tilt', 'done'], ['play_bow', 'done']]));
    expect(taskWarningLines(four.value!.clips)).toEqual(["Tasks: 'done' has 4 clips; it needs 2 or 3. The companion will skip it."]);
    const one = readManifest(tag(fox(), [['head_tilt', 'failed']]));
    expect(taskWarningLines(one.value!.clips)).toEqual(["Tasks: 'failed' has 1 clip; it needs 2 or 3. The companion will skip it."]);
    const swapped = readManifest(tag(fox(), [['look', 'working'], ['shake', 'working']]));
    expect(taskWarningLines(swapped.value!.clips)).toEqual(["Tasks: 'working' clip 'shake' is a one-shot; working is a loop. 'working' clip 'look' is a one-shot; working is a loop. The companion will skip it."]);
    const good = readManifest(tag(fox(), [
      ['sit', 'working'], ['lie', 'working'], ['sleep', 'working'],
      ['look', 'done'], ['shake', 'done'],
    ]));
    expect(taskWarningLines(good.value!.clips)).toEqual([]);
    expect(taskWarningLines(readManifest(fox()).value!.clips)).toEqual([]);
  });
});

describe('the energy still sets the pace', () => {
  it('Hyper plays fastest, then Lively, Calm, and Idle slowest', () => {
    expect(taskPace('hyper')).toBeGreaterThan(taskPace('lively'));
    expect(taskPace('lively')).toBeGreaterThan(taskPace('calm'));
    expect(taskPace('calm')).toBeGreaterThan(taskPace('idle'));
    expect(taskPace('lively')).toBe(1);
  });
});
