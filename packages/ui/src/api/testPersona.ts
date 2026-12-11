import { daemonHttpUrl } from '../lib/daemon.ts';
import type { ReplyDraftEvent, ReplySkippedEvent } from './events.ts';

interface TestPersonaScenario {
  username: string;
  displayName: string;
  message: string;
  hint: string;
}

interface FilteredOutcome {
  type: 'filtered';
  chatId: string;
  reason: string;
  detail?: string;
}

export interface TestPersonaResult {
  scenario: TestPersonaScenario;
  chatId: string;
  outcome:
    | ReplyDraftEvent
    | ReplySkippedEvent
    | FilteredOutcome
    | { type: 'timeout'; chatId: string };
}

interface TestPersonaResponse {
  results: TestPersonaResult[];
}

export async function runPersonaTest(id: string): Promise<TestPersonaResponse> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}/test`), {
    method: 'POST',
  });
  if (!res.ok) {
    let detail: string;
    try {
      const body = (await res.json()) as { message?: string };
      detail = body.message ?? res.statusText;
    } catch {
      detail = res.statusText;
    }
    throw new Error(detail);
  }
  return (await res.json()) as TestPersonaResponse;
}
