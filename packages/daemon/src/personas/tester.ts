import { randomUUID } from 'node:crypto';
import type { ChatEvent } from '../stream/chat/types.js';
import type { EventBus } from '../core/eventBus.js';
import type { ReplyDraftEvent, ReplySkippedEvent } from '../core/events.js';
import type { PersonaManager } from './manager.js';

/**
 * Canned scenarios for the "Test persona" button. The set deliberately
 * exercises the full filter taxonomy — direct mention, bare-name mention,
 * a non-mention question (filtered out unless respondToQuestions is on),
 * a chatter-spam-style command, and a viewer-style observation. The
 * persona's CLAUDE.md decides whether and how to respond.
 */
const SCENARIOS: Array<{
  username: string;
  displayName: string;
  message: string;
  /** Hint shown in the UI explaining what this scenario tests. */
  hint: string;
}> = [
  {
    username: 'animefan42',
    displayName: 'AnimeFan42',
    message: `@{persona} thoughts on Mushoku Tensei season 2?`,
    hint: 'direct @-mention, anime topic',
  },
  {
    username: 'pog_chan',
    displayName: 'PogChan',
    message: 'wait {persona} can you actually talk in chat??',
    hint: 'bare-name mention, meta question',
  },
  {
    username: 'rng_streamer',
    displayName: 'RngStreamer',
    message: 'GG everyone, that boss fight was wild',
    hint: 'no mention — should be skipped by mention-only personas',
  },
  {
    username: 'lurker_001',
    displayName: 'Lurker001',
    message: '!so {persona}',
    hint: 'starts with `!` — should hit ignorePrefix',
  },
  {
    username: 'quillon_fan',
    displayName: 'QuillonFan',
    message: '@{persona} which magic school feels strongest in the lore?',
    hint: 'in-character lore question, longer message',
  },
];

interface PersonaFilteredOutcome {
  type: 'filtered';
  chatId: string;
  /** Stable reason code from the filter (`ignored_sender`, `no_match`, …). */
  reason: string;
  detail?: string;
}

interface PersonaTestResult {
  scenario: {
    username: string;
    displayName: string;
    message: string;
    hint: string;
  };
  /** The synthesised chat event id used so the UI can correlate. */
  chatId: string;
  outcome:
    | ReplyDraftEvent
    | ReplySkippedEvent
    | PersonaFilteredOutcome
    | { type: 'timeout'; chatId: string };
}

interface RunPersonaTestDeps {
  bus: EventBus;
  manager: PersonaManager;
  /** Override the per-scenario wait window (tests run a few in series). */
  perScenarioTimeoutMs?: number;
}

export async function runPersonaTest(
  personaId: string,
  deps: RunPersonaTestDeps,
): Promise<{ results: PersonaTestResult[] }> {
  const mod = deps.manager.get(personaId);
  if (!mod) throw new Error(`persona ${personaId} is not running`);
  if (mod.state !== 'running') {
    throw new Error(`persona ${personaId} is ${mod.state}, must be running`);
  }
  const persona = mod.persona;

  const results: PersonaTestResult[] = [];
  const timeoutMs = deps.perScenarioTimeoutMs ?? 25_000;

  for (const template of SCENARIOS) {
    const message = template.message.replace(/\{persona\}/g, persona.name);
    const chat: ChatEvent = {
      id: `test-${randomUUID()}`,
      ts: Date.now(),
      platform: 'twitch',
      username: template.username,
      displayName: template.displayName,
      message,
      test: true,
    };

    // Race the dispatcher's bus events for this chat id against a hard
    // per-scenario timeout. We also listen for the persona.lifecycle
    // `filter_skip` entry so the tester resolves immediately when the
    // dispatcher decides the message doesn't apply — otherwise filter
    // mismatches would all timeout.
    const outcome = await new Promise<PersonaTestResult['outcome']>((resolveOutcome) => {
      const timer = setTimeout(() => {
        unsubscribe();
        resolveOutcome({ type: 'timeout', chatId: chat.id });
      }, timeoutMs);

      const unsubscribe = deps.bus.subscribe((event) => {
        if (
          (event.type === 'reply.draft' || event.type === 'reply.skipped') &&
          event.chatId === chat.id &&
          event.personaId === personaId
        ) {
          clearTimeout(timer);
          unsubscribe();
          // A filter mismatch (test-only) is reported as its own outcome so
          // the UI can label it distinctly from a model-chosen skip.
          if (event.type === 'reply.skipped' && event.reason === 'filter_mismatch') {
            resolveOutcome({
              type: 'filtered',
              chatId: chat.id,
              reason: event.detail ?? 'no_match',
            });
          } else {
            resolveOutcome(event);
          }
        }
      });

      // Publish the synthetic chat event — dispatcher picks it up the same
      // way it would a real SB chat message, exercising the full pipeline.
      deps.bus.publish({ type: 'chat.message', chat });
    });

    results.push({
      scenario: {
        username: template.username,
        displayName: template.displayName,
        message,
        hint: template.hint,
      },
      chatId: chat.id,
      outcome,
    });
  }

  return { results };
}
