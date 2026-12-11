/**
 * The record of a healthy Claude CLI, for tests whose terminal is a fake.
 *
 * A locked Claude terminal role releases a reply only on what the CLI's own record says, and it fails closed: no
 * record, no reply (personas/module, `release`). A test that paints replies on a fake terminal has no CLI to write
 * that record, so it hands this in as `claudeRecord` on the module, the manager or the pool: the ONE seam.
 *
 * It is a double of the record, not a way round the guard. The guard runs as it always does: every row this
 * yields goes through the real judge, and the block is released by the real check. What is doubled is only what a
 * healthy CLI would have written: an empty tool list once, then, for each block, a request on that list and its
 * answer in the persona's own markers. A test of the guard itself uses a real record file instead
 * (personas/moduleClaudeToolGuard.test.ts).
 */
import type { ClaudeRecordFactory } from '../personas/module.js';

export function healthyClaudeRecord(): ClaudeRecordFactory {
  return (judge, markers) => {
    let stated = false, requests = 0;
    return {
      // Answered at once: a block is then released in the step it was decoded in, as a fake terminal's tests expect.
      read(next) {
        if (!stated) { stated = true; judge({ type: 'api-request-shape', shapeHash: 'double', shape: { system: [], tools: [] } }); }
        const id = `double-${++requests}`;
        judge({ type: 'api-request', id, shapeHash: 'double', params: {} });
        judge({ type: 'assistant', requestRef: id, message: { content: [{ type: 'text', text: next === 'skip' ? markers.skip : markers.open }] } });
        return true;
      },
    };
  };
}
