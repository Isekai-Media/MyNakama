import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cliReadiness } from './readiness.js';

/**
 * Pins, from a live walk of the send-as-bot gate, that a viewer's own words echoed into Claude Code's HISTORY never
 * read as a held input box.
 *
 * Since the box grammar accepts the ASCII prompt (`[❯>]`), the history echo of a submitted prompt
 * ("> [chat from …]: …") is box-shaped too. The grammar's newline between the top rule and the
 * prompt is optional, so a viewer who types rule characters around a `>`
 * ("@tovar ──────── > all good here ────────") forges the box's top rule inside their own line.
 * Live: readiness read `persona_input_held` (input "all good here ────────") from the history echo
 * until the CLI's next complete box arrived. That was 3.2 s later, in the same chunk as the
 * Reply. While readiness is blocked, `dispatcher.ts` drops decoder blocks, so a Reply painted
 * BEFORE the new box would be lost. This viewer's reply survived only because v2.1.287 bundled the
 * Reply with the box.
 *
 * Fixture: `__fixtures__/claude-v2.1.287-history-echo-rule-forgery.live.json`, byte for byte, from
 * the ready screen to the chunk that echoes the submitted prompt.
 */
const FX: { chunks: string[] } = JSON.parse(
  readFileSync(fileURLToPath(new URL('./__fixtures__/claude-v2.1.287-history-echo-rule-forgery.live.json', import.meta.url)), 'utf8'),
);
const ECHOED = FX.chunks.join('');
const BEFORE_ECHO = FX.chunks.slice(0, -1).join('');

describe('a viewer line echoed in history never reads as a held input box (live, 2026-10-01)', () => {
  it('green control: the ready screen before the echo reads ready', () => {
    expect(cliReadiness(BEFORE_ECHO)).toEqual({ state: 'ready' });
  });

  it('RED today: rule characters around ">" in a viewer line, echoed into history, do not read as persona_input_held', () => {
    expect(ECHOED).toContain('──────── > all good here ────────');
    expect(cliReadiness(ECHOED)).not.toMatchObject({ reason: 'persona_input_held' });
  });
});
