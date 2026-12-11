import { describe, expect, it } from 'vitest';
import { sendBotReply } from './botReply.js';

/**
 * Pinned from a walk of the send-as-bot gate (dry seam), where the command refusal
 * checks only the FIRST character of the reply. A reply whose SECOND line starts with `/`, `.` or `!`
 * reaches Streamer.bot's SendMessage untouched (dry probe on the real `sendBotReply`:
 * "sure thing!\n/ban viewer" was sent). `clampReply` keeps newlines, and the persona's "[Name] "
 * prefix covers only line 1. Whether Streamer.bot or Twitch then splits the lines into separate
 * messages is [INFERRED], not observed live (send-as-bot stays OFF). The pin asserts the property
 * only: no line we hand to SendMessage may begin with a command prefix.
 *
 * SEVERITY: latent (defense in depth). Today's chat path cannot produce a newline here, because
 * `personas/decoder.ts:210` collapses all whitespace in a Reply to single spaces (0 of 9 live drafts
 * on 2026-10-01 contained one). It bites if any other caller, or a future decoder change, hands
 * `sendBotReply` multi-line text.
 */
const PREFIX = /^[\s\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]*[!/.]/u;
const LINE_BREAK = new RegExp(['\r\n', '\r', '\n', String.fromCharCode(0x2028), String.fromCharCode(0x2029)].join('|'));
async function sent(message: string): Promise<string | null> {
  let out: string | null = null;
  await sendBotReply(async (name, fields) => {
    if (name === 'GetBroadcaster') return { ok: true, data: { platforms: { twitch: { botUserId: 'bot', broadcastUserId: 'owner' } } } };
    if (name === 'SendMessage') out = String(fields.message);
    return { ok: true };
  }, 'twitch', message);
  return out;
}

describe('no line handed to the bot sender starts with a chat-command prefix', () => {
  it('green control: a one-line command reply is refused (the landed gate)', async () => {
    expect(await sent('/ban viewer')).toBeNull();
  });
  it.each([
    ['a second line', 'sure thing!\n/ban viewer'],
    ['a CRLF second line', 'sure thing!\r\n.timeout viewer 600'],
    ['a named reply with a second line', '[Tovar] ok\n!givepoints viewer 1000'],
  ])('RED today: %s starting with a prefix is refused or flattened', async (_label, message) => {
    const out = await sent(message);
    const lines = out === null ? [] : out.split(LINE_BREAK);
    expect(lines.filter((l) => PREFIX.test(l))).toEqual([]);
  });
});
