/** Vitest timeouts do not cancel an async body. Drain its work before removing its fixtures. */
export function ownedTestWork() {
  const pending = new Set<Promise<unknown>>();
  return {
    run<T>(body: () => Promise<T>): Promise<T> {
      const work = body();
      pending.add(work);
      void work.then(() => pending.delete(work), () => pending.delete(work));
      return work;
    },
    async drain(): Promise<void> {
      // The original test still owns any rejection; a timed-out test remains failed.
      await Promise.allSettled([...pending]);
    },
  };
}
