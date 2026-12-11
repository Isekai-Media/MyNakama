/**
 * Who may reach the gate. The reply decoder and the dispatcher never do: a model's reply and a viewer's
 * line have no code path to an action. Read from the source, so a later import turns this red.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..', '..');
const GATE_IMPORT = /from\s+['"][^'"]*(?:security\/moderation\/|moderation\/(?:gate|actions|secret)|routes\/moderation|\.\/moderation)[^'"]*['"]/;

/** The route, its wiring (the integrator's), and the module's own files. */
const ALLOWED = new Set(['server/routes/moderation.ts', 'server/http.ts', 'index.ts']);

function sourceFiles(): string[] {
  return (readdirSync(SRC, { recursive: true, encoding: 'utf8' }) as string[])
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => f.split(sep).join('/'));
}

describe('who imports the gate', () => {
  it('the scan sees the source tree', () => {
    const files = sourceFiles();
    expect(files).toContain('stream/chat/dispatcher.ts');
    expect(files).toContain('personas/decoder.ts');
    expect(files).toContain('security/moderation/gate.ts');
  });

  it.each(['stream/chat/dispatcher.ts', 'personas/decoder.ts', 'stream/streamerBot/botReply.ts', 'avatar/brain.ts', 'avatar/conversation.ts'])(
    '%s never names it',
    (file) => {
      const text = readFileSync(join(SRC, file), 'utf8');
      expect(text).not.toMatch(GATE_IMPORT);
      expect(text).not.toMatch(/moderationGate|createModerationGate|\/api\/moderation/);
    },
  );

  it('outside the module, only the route and its wiring import it', () => {
    const importers = sourceFiles()
      .filter((f) => !f.startsWith('security/moderation/'))
      .filter((f) => GATE_IMPORT.test(readFileSync(join(SRC, f), 'utf8')));
    expect(importers.filter((f) => !ALLOWED.has(f))).toEqual([]);
  });

  it('the gate reads no chat store: a planted row can never choose a target', () => {
    for (const file of ['security/moderation/gate.ts', 'security/moderation/actions.ts', 'server/routes/moderation.ts']) {
      const text = readFileSync(join(SRC, file), 'utf8');
      expect(text).not.toMatch(/chat\/store|ChatStore/);
    }
  });

  it('the route never signs', () => {
    const route = readFileSync(join(SRC, 'server/routes/moderation.ts'), 'utf8');
    expect(route).not.toMatch(/signModeration/);
  });
});
