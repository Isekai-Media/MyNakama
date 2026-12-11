/**
 * Test-only: reads a contract document under `docs/engine/contracts/` and returns its fenced JSON blocks by tag
 * (```json pin, ```json example, ```json invalid). This is how each contract's test pins the document to the module.
 * Never imported by app code.
 */
import { readFileSync } from 'node:fs';

const CONTRACTS_DIR = new URL('../../../../../../docs/engine/contracts/', import.meta.url);

export interface ContractDoc {
  /** The single ```json pin block. */
  pin: unknown;
  /** Every ```json example block: each must validate clean. */
  examples: unknown[];
  /** Every ```json invalid block: each must fail validation. */
  invalids: unknown[];
}

const FENCE = /```json[ \t]+(pin|example|invalid)[ \t]*\r?\n([\s\S]*?)\r?\n```/g;

export function readContractDoc(file: string): ContractDoc {
  const text = readFileSync(new URL(file, CONTRACTS_DIR), 'utf8');
  const blocks: Record<'pin' | 'example' | 'invalid', unknown[]> = { pin: [], example: [], invalid: [] };
  for (const m of text.matchAll(FENCE)) {
    const tag = m[1] as 'pin' | 'example' | 'invalid';
    try {
      blocks[tag].push(JSON.parse(m[2]!));
    } catch (e) {
      throw new Error(`${file}: a \`json ${tag}\` block is not valid JSON (${(e as Error).message})`);
    }
  }
  if (blocks.pin.length !== 1) throw new Error(`${file}: expected exactly one \`json pin\` block, found ${blocks.pin.length}`);
  return { pin: blocks.pin[0], examples: blocks.example, invalids: blocks.invalid };
}
