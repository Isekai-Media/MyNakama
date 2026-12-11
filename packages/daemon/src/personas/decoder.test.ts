import { describe, expect, it, vi } from 'vitest';
import { ReplyDecoder, type DecoderBlock, stripAnsi } from './decoder.js';

const MARKERS = {
  openMarker: '🎤 Reply:',
  closeMarker: '🎤 End',
  skipMarker: '🎤 Skip:',
};

function collect(): {
  blocks: DecoderBlock[];
  onBlock: (b: DecoderBlock) => void;
} {
  const blocks: DecoderBlock[] = [];
  return { blocks, onBlock: (b) => blocks.push(b) };
}

describe('ReplyDecoder', () => {
  it('preserves opening offsets across split markers, ANSI and fallback continuation', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed('noise \x1b[31m🎤 R');
    const before = dec.offset;
    dec.feed('eply: first\n\n🎤 Reply: second');
    dec.feed(' 🎤 End');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.startOffset).toBe(7);
    expect(blocks[0]!.startOffset).toBeLessThanOrEqual(before);
    expect(blocks[1]!.startOffset).toBeGreaterThan(before);
    expect(dec.offset).toBe('noise 🎤 Reply: first\n\n🎤 Reply: second 🎤 End'.length);
    dec.dispose();
  });

  it('drops normalized reply replays for a decoder session', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    for (const text of ['answer A', 'answer\n A', 'answer B']) dec.feed(`🎤 Reply: ${text} 🎤 End`);
    expect(blocks.map(b => b.text)).toEqual(['answer A', 'answer B']);
    dec.dispose();
  });
  it('parses a single full reply block', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed('preamble noise 🎤 Reply: hello world 🎤 End trailing chrome');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: 'reply',
      text: 'hello world',
      fallback: false,
    });
    dec.dispose();
  });

  it('parses a skip block', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed('🎤 Skip: not directed at me 🎤 End');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: 'skip',
      text: 'not directed at me',
      fallback: false,
    });
    dec.dispose();
  });

  it('handles markers split across chunks', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    // Split mid-marker bytes — common with small PTY reads.
    dec.feed('text before 🎤 R');
    dec.feed('eply: split chunk content 🎤 ');
    dec.feed('End rest');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.text).toBe('split chunk content');
    dec.dispose();
  });

  it('strips ANSI escape sequences before scanning', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed(
      // Colour codes around the marker — claude TUIs emit these.
      '\x1b[38;2;236;72;153m🎤 Reply:\x1b[0m clean text \x1b[2m🎤 End\x1b[0m',
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.text).toBe('clean text');
    dec.dispose();
  });

  it('detects multiple reply blocks in one feed', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed('🎤 Reply: first 🎤 End padding 🎤 Reply: second 🎤 End');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.text).toBe('first');
    expect(blocks[1]?.text).toBe('second');
    dec.dispose();
  });

  it('soft-closes on double newline as fallback', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed('🎤 Reply: forgot the end marker\n\nchrome past block');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: 'reply',
      text: 'forgot the end marker',
      fallback: true,
    });
    dec.dispose();
  });

  it('fires the idle timer as a final fallback', () => {
    vi.useFakeTimers();
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock, idleTimeoutMs: 1000 });
    dec.feed('🎤 Reply: hanging without close');
    expect(blocks).toHaveLength(0);
    vi.advanceTimersByTime(1500);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: 'reply',
      text: 'hanging without close',
      fallback: true,
    });
    dec.dispose();
    vi.useRealTimers();
  });

  it('ignores text that never enters a block', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed('just some claude output with no markers anywhere');
    expect(blocks).toHaveLength(0);
    dec.dispose();
  });

  it('trims whitespace from the captured text', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed('🎤 Reply:   leading + trailing space   🎤 End');
    expect(blocks[0]?.text).toBe('leading + trailing space');
    dec.dispose();
  });

  it('converts Claude Code cursor-forward escapes (CUF) into spaces', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    // Claude Code emits inter-word spaces as ESC[1C — stripping them would
    // join the words together.
    dec.feed('🎤 Reply: hello\x1b[1Cthere\x1b[1Cfriend 🎤 End');
    expect(blocks[0]?.text).toBe('hello there friend');
    dec.dispose();
  });

  it('treats cursor-position (CUP) wraps and \\r\\n as a single space', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed('🎤 Reply: line one\x1b[14;3Hline two\r\n  line three 🎤 End');
    expect(blocks[0]?.text).toBe('line one line two line three');
    dec.dispose();
  });

  it('handles an ANSI escape split across chunk boundaries', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    // ESC[1C split so the ESC lands at the end of one chunk.
    dec.feed('🎤 Reply: the\x1b');
    dec.feed('[1Cways of this 🎤 End');
    expect(blocks[0]?.text).toBe('the ways of this');
    dec.dispose();
  });
});

describe('stripAnsi', () => {
  it('removes CSI sequences', () => {
    expect(stripAnsi('\x1b[31mred\x1b[0m text')).toBe('red text');
  });
  it('removes OSC sequences', () => {
    expect(stripAnsi('\x1b]0;title\x07rest')).toBe('rest');
  });
  it('passes plain text through', () => {
    expect(stripAnsi('hello')).toBe('hello');
  });
});

describe('ReplyDecoder lines', () => {
  it('keeps the block\'s own line breaks in `lines`, each line folded; `text` stays one folded line', () => {
    const { blocks, onBlock } = collect();
    const dec = new ReplyDecoder({ ...MARKERS, onBlock });
    dec.feed('\n🎤 Reply:\n  Which   colour do you\tlike best?\n\nASKED  \n🎤 End\n');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.text).toBe('Which colour do you like best? ASKED');
    expect(blocks[0]!.lines).toBe('Which colour do you like best?\nASKED');
    dec.dispose();
  });
});
