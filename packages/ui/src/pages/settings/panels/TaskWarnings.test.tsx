import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { TaskWarningList } from './TaskWarnings.tsx';
import { warningsForManifest } from './taskWarningRead.ts';

const FOX = new URL('../../../../../../library/companions/ground-quadruped/fox/companion.json', import.meta.url);

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return elements(node.type(node.props));
  return [node, ...elements(node.props?.children)];
}

it('a wrong count and a wrong loop each get one line, and a good set or no set gets none', () => {
  const fox = JSON.parse(readFileSync(FOX, 'utf8')) as { clips: { name: string; set?: string; loop: boolean }[] };
  expect(warningsForManifest(fox)).toEqual([]);
  const four = structuredClone(fox);
  for (const name of ['look', 'shake', 'head_tilt', 'play_bow']) {
    const clip = four.clips.find((c) => c.name === name);
    if (!clip) throw new Error(name);
    clip.set = 'done';
  }
  expect(warningsForManifest(four)).toEqual(["Tasks: 'done' has 4 clips; it needs 2 or 3. The companion will skip it."]);
  const swapped = structuredClone(fox);
  for (const name of ['look', 'shake']) {
    const clip = swapped.clips.find((c) => c.name === name);
    if (!clip) throw new Error(name);
    clip.set = 'working';
  }
  expect(warningsForManifest(swapped)).toEqual(["Tasks: 'working' clip 'shake' is a one-shot; working is a loop. 'working' clip 'look' is a one-shot; working is a loop. The companion will skip it."]);
  const good = structuredClone(fox);
  for (const [name, set] of [['sit', 'working'], ['lie', 'working'], ['look', 'done'], ['shake', 'done']] as const) {
    const clip = good.clips.find((c) => c.name === name);
    if (!clip) throw new Error(name);
    clip.set = set;
  }
  expect(warningsForManifest(good)).toEqual([]);
});

it('the line is a paragraph under the companion, and an empty list shows nothing', () => {
  const line = "Tasks: 'done' has 4 clips; it needs 2 or 3. The companion will skip it.";
  const shown = elements(<TaskWarningList lines={[line]} />).filter((n) => n.type === 'p');
  expect(shown.map((n) => n.props.children)).toEqual([line]);
  expect(elements(<TaskWarningList lines={[]} />)).toEqual([]);
});
