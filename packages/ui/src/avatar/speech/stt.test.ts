import { describe, expect, it, vi } from 'vitest';
import { createSttProvider } from './stt.ts';
import { SpeechSegmenter } from './speechSegmenter.ts';
describe('Nemotron capture boundary', () => {
  it('selects only Nemotron and does not start capture on construction', () => expect(createSttProvider().id).toBe('nemotron'));
  it('ignores silence but preserves a short last word on stop', () => {
    const emit = vi.fn(), segmenter = new SpeechSegmenter(emit);
    segmenter.feed(new Float32Array(1024)); expect(emit).not.toHaveBeenCalled();
    segmenter.feed(new Float32Array(512).fill(0.1)); segmenter.finish();
    expect(emit).toHaveBeenCalledTimes(1); expect(emit.mock.calls[0]![0].length).toBe(1536); expect(emit.mock.calls[0]![1]).toBe(true);
  });
  it('emits an empty final marker after a full append batch', () => {
    const emit = vi.fn(), segmenter = new SpeechSegmenter(emit);
    segmenter.feed(new Float32Array(9600).fill(0.1)); segmenter.finish();
    expect(emit.mock.calls.map(call => [call[0].length, call[1]])).toEqual([[9600, false], [0, true]]);
  });
  it('seals a thought at silence and starts a distinct next thought', () => {
    const emit = vi.fn(), segmenter = new SpeechSegmenter(emit);
    segmenter.feed(new Float32Array(128).fill(0.1)); segmenter.feed(new Float32Array(9600));
    segmenter.feed(new Float32Array(128).fill(0.1)); segmenter.finish();
    expect(emit.mock.calls.map(call => call[1])).toEqual([true, true]);
  });
  it("reports voice: on when a thought starts, off when it is sealed, so the wake loop can wait for the pause (card: Nakama wake by name, D3)", () => {
    const voice = vi.fn(), segmenter = new SpeechSegmenter(vi.fn(), voice);
    segmenter.feed(new Float32Array(1024)); expect(voice).not.toHaveBeenCalled();
    segmenter.feed(new Float32Array(128).fill(0.1)); expect(voice.mock.calls).toEqual([[true]]);
    segmenter.feed(new Float32Array(128).fill(0.1)); expect(voice.mock.calls).toEqual([[true]]);
    segmenter.feed(new Float32Array(9600)); expect(voice.mock.calls).toEqual([[true], [false]]);
    segmenter.finish(); expect(voice.mock.calls).toEqual([[true], [false]]);
    segmenter.feed(new Float32Array(128).fill(0.1)); segmenter.finish();
    expect(voice.mock.calls).toEqual([[true], [false], [true], [false]]);
  });
});
