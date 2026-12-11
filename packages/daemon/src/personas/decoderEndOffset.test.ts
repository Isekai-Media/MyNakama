import { describe, expect, it, vi } from 'vitest';
import { ReplyDecoder, type DecoderBlock } from './decoder.js';

const markers = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' };

describe('reply end checkpoints use raw PTY string positions', () => {
  it('preserves the exact end across every split of ANSI and reply markers', () => {
    const prefix = '\x1b[2J\x1b]0;session\x07old screen\r\n';
    const reply = '\x1b[31m🎤 Reply: hi\x1b[3Cthere\x1b[12;3Hfriend 🎤\x1b[1CEnd';
    const suffix = '\x1b[0m\r\n────────\r\n> \r\n────────';
    const stream = prefix + reply + suffix;
    for (let split = 0; split <= stream.length; split++) {
      const blocks: DecoderBlock[] = [];
      const decoder = new ReplyDecoder({ ...markers, onBlock: b => blocks.push(b) });
      decoder.feed(stream.slice(0, split));
      decoder.feed(stream.slice(split));
      expect(blocks, `split ${split}`).toHaveLength(1);
      expect(blocks[0]?.endOffset, `split ${split}`).toBe(prefix.length + reply.length);
      expect(blocks[0]?.text).toBe('hi there friend');
      decoder.dispose();
    }
  });

  it('gives each reply and skip its own boundary in a shared chunk', () => {
    const blocks: DecoderBlock[] = [];
    const decoder = new ReplyDecoder({ ...markers, onBlock: b => blocks.push(b) });
    const reply = '🎤 Reply: first 🎤 End';
    const skip = '\x1b[32m🎤 Skip: second 🎤 End';
    decoder.feed(reply + skip + '\r\nempty box');
    expect(blocks.map(b => b.endOffset)).toEqual([reply.length, reply.length + skip.length]);
    decoder.dispose();
  });

  it('soft close ends at the second newline, before a bundled box', () => {
    const blocks: DecoderBlock[] = [];
    const decoder = new ReplyDecoder({ ...markers, onBlock: b => blocks.push(b) });
    const reply = '🎤 Reply: fallback\r\n\x1b[0m\r\n';
    decoder.feed(reply + '────────\r\n> \r\n────────');
    expect(blocks[0]?.endOffset).toBe(reply.length);
    expect(blocks[0]?.fallback).toBe(true);
    decoder.dispose();
  });

  it('idle fallback includes the latest raw stream boundary', () => {
    vi.useFakeTimers();
    const blocks: DecoderBlock[] = [];
    const decoder = new ReplyDecoder({ ...markers, idleTimeoutMs: 10, onBlock: b => blocks.push(b) });
    try {
      const reply = '🎤 Reply: fallback\x1b[0m';
      decoder.feed(reply);
      vi.advanceTimersByTime(10);
      expect(blocks[0]?.endOffset).toBe(reply.length);
    } finally {
      decoder.dispose();
      vi.useRealTimers();
    }
  });
});
