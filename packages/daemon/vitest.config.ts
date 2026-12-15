import { availableParallelism } from 'node:os';
import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * The daemon suite's shared budgets. Measured on a 16-thread machine, with
 * two live stacks running beside it: the folder at vitest's default of 15 forks failed 38 tests in 19 files (16 on
 * the 5 s test budget, 12 on the 10 s hook budget, the rest on real-clock waits and Windows ENOTEMPTY); at 2 forks it
 * failed 3. The daemon's tests are file-system heavy (a memory file, a notes tree, a second brain per test), so a
 * fork per thread queues them on the disk and stretches every wall-clock wait 10 to 20 times.
 *
 * After the fix (every wait on a condition or fake time, the budgets below), the same folder beside a looping build
 * of main: 4 forks green 3 runs of 3 (6221/6221, 95-101 s); 8 forks green 3 of 4 (60-69 s; the red run's two reds
 * are in files outside this fix); 15 forks green 1 of 1 (50 s). The fewest reds per run were at 4.
 *
 * WORKERS: a quarter of the machine's threads, never fewer than 2 nor more than 8 (4 on 16 threads). A quarter left
 * the build and the live stacks the most room, and was the one count with no red beside the build, for about 35 s
 * more per run than 8. A share, not a flat number, so a smaller machine is not over-subscribed; the ceiling of 8 is
 * the disk's, not the cores' (these tests queue on the file system). The runs were measured when
 * the chat tests flaked under load.
 *
 * BUDGETS: ceilings, never sleeps. A test still fails when it hangs; a busy machine simply never reaches them. Every
 * wait inside a test is on a condition with its own explicit bound, or on fake time.
 */
const WORKERS = Math.max(2, Math.min(8, Math.floor(availableParallelism() / 4)));

// Tests read the contracts package from its source, so they never run against a stale build of it.
export default defineConfig({
  resolve: { conditions: ['nakama-source'] },
  ssr: { resolve: { conditions: ['nakama-source', ...defaultServerConditions] } },
  test: {
    pool: 'forks',
    maxWorkers: WORKERS,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
