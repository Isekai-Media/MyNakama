/** The brain sends a conversation reply whole as ONE `replyLine` to the hub, beside the says, never as a say. */
import { describe, expect, it } from 'vitest';
import { AvatarBrain } from './brain.js';
import { EventBus } from '../core/eventBus.js';
import { defaultAvatarConfig, type AvatarCommand } from './types.js';
import type { PersonaConfig } from '../personas/types.js';
import { REPLY_LINE_MAX_CHARS } from '@nakama/contracts/avatar';

function hub(connected = true) {
  const sent: AvatarCommand[] = [];
  return { sent, connected, watched: true, send: (c: AvatarCommand) => { sent.push(c); } };
}
const persona = { id: 'tovar', avatar: { ...defaultAvatarConfig(), enabled: true } } as unknown as PersonaConfig;
const manager = { list: () => [{ persona, state: 'running' }] } as never;
const TABLE = 'Here.\n| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |';

describe('the reply line', () => {
  it('goes to the hub once, whole and raw, with the captions that speak it, and is no say', () => {
    const h = hub();
    const brain = new AvatarBrain({ bus: new EventBus(), hub: h as never, manager });
    brain.showConversationReply({ text: TABLE, spoken: ['Here.'] });
    expect(h.sent).toEqual([{ v: 1, cmd: 'replyLine', text: TABLE, spoken: ['Here.'] }]);
  });

  it('a reply past the cap is cut at a line break; an empty one or a closed hub sends nothing', () => {
    const h = hub();
    const brain = new AvatarBrain({ bus: new EventBus(), hub: h as never, manager });
    brain.showConversationReply({ text: `${'row of words\n'.repeat(1000)}`, spoken: [] });
    const sent = h.sent[0] as { text: string };
    expect(sent.text.length).toBeLessThanOrEqual(REPLY_LINE_MAX_CHARS);
    expect(sent.text.endsWith('\n…')).toBe(true);
    brain.showConversationReply({ text: '   ', spoken: [] });
    expect(h.sent).toHaveLength(1);
    const closed = hub(false);
    new AvatarBrain({ bus: new EventBus(), hub: closed as never, manager }).showConversationReply({ text: 'Hi.', spoken: ['Hi.'] });
    expect(closed.sent).toEqual([]);
  });
});
