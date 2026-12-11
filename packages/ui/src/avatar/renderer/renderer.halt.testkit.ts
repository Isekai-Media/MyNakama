/**
 * Ends the renderers a test file builds on REAL timers. A renderer left running arms
 * its pacing timer for good; once the test's `afterEach` has taken the stubbed `requestAnimationFrame` away, that timer's
 * check asks for a frame of a page that has none, an unhandled error the suite pins on whatever file runs then. The
 * tests' GPU and page are stubs, so `dispose()` (listeners to remove, a context to lose) cannot run on them: the
 * renderer's own `haltFrames`, dispose's first half, ends it.
 *
 * `keep` each renderer as it is built; call `haltAll()` FIRST in the file's own `afterEach`, before the stubs go.
 */
import type { AvatarRenderer } from './renderer.ts';

export function haltedRenderers(): { keep: <R extends AvatarRenderer>(renderer: R) => R; haltAll: () => void } {
  const live: AvatarRenderer[] = [];
  return {
    keep: (renderer) => { live.push(renderer); return renderer; },
    haltAll: () => { for (const r of live.splice(0)) (r as unknown as { haltFrames(): void }).haltFrames(); },
  };
}
