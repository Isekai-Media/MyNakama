import { describe, expect, it, vi } from 'vitest';
import { AvatarRenderer } from './renderer.ts';

describe('renderer silence',()=>{
  it('cancels speech and pending output even with no avatar model loaded',()=>{
    const target={
      sayToken:3,clearVisualSay:vi.fn(),voice:{cancel:vi.fn()},
      pendingReaction:{id:'old'},pendingReactionTimer:0,speaking:true,setThinking:vi.fn(),releaseReplyHold:vi.fn(),
      wakeFrames:vi.fn(), // every command wakes the governed frame loop (the app seam card)
    };
    AvatarRenderer.prototype.handleCommand.call(target as never,{cmd:'silence'});
    expect(target.voice.cancel).toHaveBeenCalledOnce();
    expect(target.clearVisualSay).toHaveBeenCalledOnce();
    expect(target.sayToken).toBe(4);
    expect(target.speaking).toBe(false);
    expect(target.pendingReaction).toBeNull();
    expect(target.setThinking).toHaveBeenCalledWith(false);
    expect(target.wakeFrames).toHaveBeenCalledOnce();
  });
});
