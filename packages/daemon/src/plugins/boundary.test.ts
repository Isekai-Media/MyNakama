/**
 * THE PLUGIN DOOR'S IMPORT BOUNDARY (design "Nakama plugin door — architecture"
 * V1: the door's code never holds the Brain, the notes, the yes-gate or the settings). Read by grep, as
 * `memory/notebook/boundary.test.ts` pins the notebook, so a later import fails here and not in a review.
 *
 * Nothing under `plugins/**` (tests aside) may import, statically, dynamically or by `require`:
 *   `brain/`, `avatar/conversation`, `secondBrain/` (the notes and the yes-gate), `notebook/`, `memory/`, `pty/`,
 *   `settings/` (the settings store and its writers).
 * The one named exception: the bus, for the plugin's own helper door. A file may import `brain/bus` for its TYPES
 * only (the door is handed in at the composition root), and the only door it may name is `doorFor('plugin')`.
 *
 * Green on `main` because `plugins/` holds no source yet; the positive controls at the bottom prove the reader
 * catches each form, so the green is not an empty walk.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('..', import.meta.url));
const PLUGINS = fileURLToPath(new URL('.', import.meta.url));

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}
const rel = (p: string) => relative(SRC, p).replace(/\\/g, '/');

/** Where the door's code may never reach, as paths under `daemon/src`. */
const FORBIDDEN = [/^brain\/(?!agents\/)/, /^avatar\/conversation(\.js|\.ts)?$/, /^memory\/secondBrain\//, /^memory\/notebook\//, /^memory\/[^/]+$/, /^cli\/pty\//, /^settings\//];
const BUS = /^brain\/bus(\.js|\.ts)?$/;

interface Use { spec: string; target: string; typeOnly: boolean }

/** Every module a source names: `import … from`, `export … from`, `import('…')`, `require('…')`. */
function usesOf(file: string, text: string): Use[] {
  const out: Use[] = [];
  const shapes = [
    /\b(import|export)\s+(type\s+)?[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
    /\brequire\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g,
  ];
  for (const [i, shape] of shapes.entries()) {
    for (const m of text.matchAll(shape)) {
      const spec = i === 0 ? m[3]! : m[1]!;
      const typeOnly = i === 0 && Boolean(m[2]);
      const target = spec.startsWith('.') ? relative(SRC, resolve(dirname(file), spec)).replace(/\\/g, '/') : spec;
      out.push({ spec, target, typeOnly });
    }
  }
  return out;
}

/** The boundary's verdict on one source: the reasons it breaks, none when it holds. */
function breaches(file: string, text: string): string[] {
  const why: string[] = [];
  for (const use of usesOf(file, text)) {
    if (BUS.test(use.target)) {
      if (!use.typeOnly) why.push(`${use.spec}: the bus may be imported for its types only`);
      continue;
    }
    if (FORBIDDEN.some((f) => f.test(use.target))) why.push(`${use.spec}: forbidden`);
  }
  for (const m of text.matchAll(/\bdoorFor\s*\(\s*([^)]*)\)/g)) if (m[1]!.trim() !== "'plugin'") why.push(`doorFor(${m[1]}): only doorFor('plugin')`);
  return why;
}

describe('the plugin door\'s import boundary', () => {
  it('no source under plugins/ imports the Brain, the notes, the yes-gate, the notebook, memory, the PTY or the settings', () => {
    const sources = walk(PLUGINS);
    for (const p of sources) expect(breaches(p, readFileSync(p, 'utf8')), rel(p)).toEqual([]);
  });

  describe('the reader catches each form (positive controls)', () => {
    const at = join(PLUGINS, 'door', 'route.ts');
    it.each([
      ["import { BrainBus } from '../../brain/bus.js';", 'types only'],
      ["import { ConversationService } from '../../avatar/conversation.js';", 'forbidden'],
      ["import type { YesNeed } from '../../memory/secondBrain/theYes.js';", 'forbidden'],
      ["import { NotebookStore } from '../../memory/notebook/store.js';", 'forbidden'],
      ["import { MemoryStore } from '../../memory/store.js';", 'forbidden'],
      ["import { fencedData } from '../../cli/pty/inject.js';", 'forbidden'],
      ["import { SettingsStore } from '../../settings/store.js';", 'forbidden'],
      ["export { BrainBus } from '../../brain/bus.js';", 'types only'],
      ["const m = await import('../../memory/secondBrain/index.js');", 'forbidden'],
      ["const m = require('../../brain/turnGate.js');", 'forbidden'],
      ["import '../../memory/notebook/voice.js';", 'forbidden'],
      ["bus.doorFor('chat').send(x);", "only doorFor('plugin')"],
    ])('%s', (line, reason) => {
      const why = breaches(at, line);
      expect(why.length, line).toBeGreaterThan(0);
      expect(why.join(' ')).toContain(reason);
    });
    it('the named exception passes: the bus\'s type, and the plugin\'s own door', () => {
      expect(breaches(at, "import type { BrainBus, HelperDoor } from '../../brain/bus.js';\nconst door = bus.doorFor('plugin');")).toEqual([]);
      expect(breaches(at, "import { PLUGIN_SOURCE } from '@nakama/contracts/plugin';\nimport { EventBus } from '../../core/eventBus.js';")).toEqual([]);
    });
  });
});
