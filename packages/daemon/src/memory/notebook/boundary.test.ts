/** Source boundaries (§ D3.1 security threat 2, § D5 security threat 12): read by grep, so a later import fails here. */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../..', import.meta.url));
const CONTRACTS = fileURLToPath(new URL('../../../../contracts/src', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}
const rel = (p: string) => relative(SRC, p).replace(/\\/g, '/');

describe('only converse mints a spoken turn', () => {
  it('outside notebook/, no source but avatar/conversation.ts names mintSpokenTurn', () => {
    const users = walk(SRC).filter((p) => !rel(p).startsWith('memory/notebook/') && readFileSync(p, 'utf8').includes('mintSpokenTurn')).map(rel);
    for (const u of users) expect(u).toBe('avatar/conversation.ts');
  });
});

describe('never on stream', () => {
  it('no contract type carries a notebook field (the overlay and chat payloads included)', () => {
    // A field, not a word: the skill book's seat name (`NOTEBOOK_SEAT = 'notebook'`) is not a payload field.
    for (const p of walk(CONTRACTS)) expect(readFileSync(p, 'utf8'), p).not.toMatch(/\bnotebook\w*\??\s*:/i);
  });
  it('the overlay socket and the overlay routes never import the notebook', () => {
    for (const p of walk(SRC).filter((f) => /server\/(ws|wsKeepalive)\.ts$|routes\/overlays\.ts$|obs\//.test(rel(f)))) {
      expect(readFileSync(p, 'utf8'), rel(p)).not.toMatch(/notebook/i);
    }
  });
});
