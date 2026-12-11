import { describe, expect, it, vi } from 'vitest';
import { ChatDispatcher } from '../../stream/chat/dispatcher.js';
import { EventBus } from '../../core/eventBus.js';
import { cliReadiness } from './readiness.js';
import { defaultAvatarConfig } from '../../avatar/types.js';

describe('held own paste alert', () => {
  it('records one Studio lifecycle alert without a recovery key or a second viewer paste', async () => {
    vi.useFakeTimers();
    try {
      const rule = '────────';
      const mod = {
        state: 'running', readiness: cliReadiness(`${rule}\n❯ \n${rule}`),
        persona: { id:'cohost', name:'Cohost', displayName:'Cohost', enabled:true,
          filters:{respondToMentions:['cohost'],respondToKeywords:[],respondToQuestions:false,ignorePrefixes:[],ignoreSenders:[]},
          cooldowns:{perPersonaSeconds:0,perChatterSeconds:0,globalCapPerHour:100},
          limits:{replyMaxChars:400}, streamerBot:{replyActionName:'Reply',messageArgName:'message',prependName:false},
          memory:{viewerMemoryEnabled:false}, commands:[], avatar:defaultAvatarConfig(),
          responseFormat:{openMarker:'Reply:',closeMarker:'End',skipMarker:'Skip:'} },
        recordChatLifecycle: vi.fn(), onDecoderBlock: () => () => {},
        write: vi.fn((text: string) => { mod.readiness = cliReadiness(`${rule}\n❯ ${text}\n${rule}\nreview and press Enter to send`); }),
      };
      const bus = new EventBus();
      const dispatcher = new ChatDispatcher({bus, manager:{list:()=>[mod]} as never,
        viewers:{touch:async()=>null} as never, sb:{connected:true,doActionAwait:vi.fn()} as never});
      const chat = {id:'one',ts:0,platform:'twitch',username:'viewer',displayName:'Viewer',message:'cohost hello',test:true};
      bus.publish({type:'chat.message',chat} as never);
      await vi.advanceTimersByTimeAsync(500);
      bus.publish({type:'chat.message',chat:{...chat,id:'two'}} as never);
      await vi.advanceTimersByTimeAsync(500);
      expect(mod.write).toHaveBeenCalledTimes(1);
      expect(mod.write.mock.calls.flat()).not.toContain('\r');
      const alerts = mod.recordChatLifecycle.mock.calls.filter(call => call[2]?.reason === 'persona_input_held_alert');
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.[1]).toContain('Open the persona terminal');
      expect(alerts[0]?.[2]).not.toHaveProperty('prompt');
      expect(dispatcher.recent().filter(e=>e.type==='reply.skipped')).toHaveLength(2);
    } finally { vi.useRealTimers(); }
  });
});
