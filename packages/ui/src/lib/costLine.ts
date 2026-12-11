import type { AgentRoleView } from '../api/agents.ts';

const HOURS_A_DAY = 24;
/** From this share of the day's ceiling the line says "close to your budget". */
const CLOSE_SHARE = 0.75;

/** The first screen's calm cost line: today's thoughts, against the budget, never a scary number. */
export function costLine(roles: readonly Pick<AgentRoleView, 'callsToday' | 'budget'>[]): string {
  const thoughts = roles.reduce((n, r) => n + r.callsToday, 0);
  const ceiling = roles.reduce((n, r) => n + r.budget.callsPerHour * HOURS_A_DAY, 0);
  const close = ceiling > 0 && thoughts >= ceiling * CLOSE_SHARE;
  const count = thoughts === 0 ? 'no thoughts yet' : thoughts === 1 ? '1 thought' : `${thoughts} thoughts`;
  return `Today: ${count}, ${close ? 'close to' : 'well within'} your budget.`;
}
