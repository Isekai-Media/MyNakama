/**
 * Test-only: the legacy D3 creature card, kept as a test fixture since swap part 1 archived the folder (removed with the
 * v1 reader's follow-up). The tests that posed the real D3 model left Nakama with its prop; only the card's data stays.
 * Never imported by app code.
 */
import { readFileSync } from 'node:fs';

const CARD = new URL('../../companion/fixtures/legacy-d3/creature.json', import.meta.url);
export const d3Card = (): Record<string, any> => JSON.parse(readFileSync(CARD, 'utf8'));
