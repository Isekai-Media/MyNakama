import { describe, expect, it, vi } from 'vitest';
import { sendBotReply } from './botReply.js';

// The reply account replaced "bot only": a shared or empty bot id now means the broadcaster speaks,
// tagged (replyAccount.test.ts). What stays: no named broadcaster, no send.
describe('bot replies need a named account', () => {
  it.each([{}, {botUserId:'bot-id'}, {botUserId:'', broadcastUserId:''}])('never sends when Streamer.bot names no broadcaster: %j', async account => {
    const request = vi.fn().mockResolvedValue({ok:true, data:{platforms:{twitch:account}}});
    expect(await sendBotReply(request, 'twitch', 'hello')).toMatchObject({ok:false,error:'bot_not_connected'});
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('sends only with bot true after checking a separate bot, never through an action', async () => {
    const request = vi.fn().mockResolvedValueOnce({ok:true,data:{platforms:{twitch:{botUserId:'bot-id',broadcastUserId:'owner-id'}}}}).mockResolvedValueOnce({ok:true});
    expect(await sendBotReply(request,'twitch','hello')).toMatchObject({ok:true});
    expect(request.mock.calls).toEqual([['GetBroadcaster',{}],['SendMessage',{platform:'twitch',message:'hello',bot:true,internal:false}]]);
  });
  it('fails closed on missing response and propagates send failure without retrying as broadcaster', async () => {
    const request = vi.fn().mockResolvedValueOnce({ok:false,error:'no_response_timeout'});
    expect((await sendBotReply(request,'twitch','hello')).ok).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce({ok:true,data:{platforms:{twitch:{botUserId:'bot-id',broadcastUserId:'owner-id'}}}}).mockResolvedValueOnce({ok:false,error:'unauthorized'});
    expect(await sendBotReply(request,'twitch','hello')).toMatchObject({ok:false,error:'unauthorized'});
    expect(request).toHaveBeenCalledTimes(3);
  });
});
