import type { LatencyStats } from '@nakama/contracts/avatar';
export type { LatencyStats } from '@nakama/contracts/avatar';

export class LatencyTracker {
  private readonly metrics = new Map<string, number[]>();

  constructor(private readonly cap = 256) {}

  /** Record one latency sample (ms) for a named leg, e.g. 'event_to_reaction'. */
  record(metric: string, ms: number): void {
    if (!(ms >= 0)) return; // ignore negatives / NaN
    let ring = this.metrics.get(metric);
    if (!ring) {
      ring = [];
      this.metrics.set(metric, ring);
    }
    ring.push(ms);
    if (ring.length > this.cap) ring.shift(); // keep the most recent `cap` samples
  }

  /** Convenience: record `now - startedAt`. */
  since(metric: string, startedAt: number, now: number): void {
    this.record(metric, now - startedAt);
  }

  /** Percentile stats for a metric, or null if no samples. */
  stats(metric: string): LatencyStats | null {
    const ring = this.metrics.get(metric);
    if (!ring || ring.length === 0) return null;
    const sorted = [...ring].sort((a, b) => a - b);
    const pct = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
    const sum = sorted.reduce((a, b) => a + b, 0);
    return {
      count: sorted.length,
      mean: sum / sorted.length,
      p50: pct(50),
      p95: pct(95),
      p99: pct(99),
      max: sorted[sorted.length - 1]!,
    };
  }

  /** All metrics' stats (for the diagnostics snapshot). */
  all(): Record<string, LatencyStats> {
    const out: Record<string, LatencyStats> = {};
    for (const metric of this.metrics.keys()) {
      const s = this.stats(metric);
      if (s) out[metric] = s;
    }
    return out;
  }

  reset(metric?: string): void {
    if (metric) this.metrics.delete(metric);
    else this.metrics.clear();
  }
}
