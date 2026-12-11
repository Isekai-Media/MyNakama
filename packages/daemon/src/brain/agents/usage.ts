/** Model calls per role: the rolling-hour budget check and today's count (for Settings → Brain). */

const HOUR_MS = 60 * 60 * 1000;
const KEEP_MS = 2 * 24 * HOUR_MS;

const localDay = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

export class AgentUsage {
  private readonly calls = new Map<string, number[]>();

  /** Is there room in the last hour for one more call? */
  allow(role: string, perHour: number, now = Date.now()): boolean {
    return this.since(role, now - HOUR_MS).length < perHour;
  }

  record(role: string, now = Date.now()): void {
    const list = (this.calls.get(role) ?? []).filter((t) => t > now - KEEP_MS);
    list.push(now);
    this.calls.set(role, list);
  }

  /** Calls today (the local day of `now`). */
  today(role: string, now = Date.now()): number {
    const day = localDay(now);
    return (this.calls.get(role) ?? []).filter((t) => localDay(t) === day).length;
  }

  private since(role: string, from: number): number[] {
    return (this.calls.get(role) ?? []).filter((t) => t > from);
  }
}
