/** The voice-in trace join: a turn takes the trace of the heard sentence its text ends with, once, within a minute. */
import { describe, expect, it } from 'vitest';
import { HEARD_KEPT, HEARD_TTL_MS, VoiceInTraces } from './voiceInTraces.js';

describe('the voice-in trace join', () => {
  it('joins the exact sentence and the page`s thought that ends with it, whatever the spacing and case', () => {
    const traces = new VoiceInTraces();
    const a = traces.heard('Wave at chat');
    expect(traces.turn('  wave   at CHAT ')).toEqual({ trace: a, joined: true, by: 'text' });
    const b = traces.heard('wave at chat');
    expect(traces.turn('hey nakama wave at chat')).toEqual({ trace: b, joined: true, by: 'text' });
  });
  it('joins once: the second turn with the same words starts a new trace', () => {
    const traces = new VoiceInTraces();
    const a = traces.heard('hello');
    traces.turn('hello');
    const again = traces.turn('hello');
    expect(again.joined).toBe(false);
    expect(again.trace).not.toBe(a);
  });
  it('a join forgets the whole thought: a three-final thought leaves nothing, and a later "yes" does not join the old trace', () => {
    const traces = new VoiceInTraces();
    traces.heard('yes'); traces.heard('wave at'); const last = traces.heard('chat');
    expect(traces.turn('yes wave at chat')).toEqual({ trace: last, joined: true, by: 'text' });
    expect(traces.size).toBe(0);
    expect(traces.turn('yes').joined).toBe(false);
  });
  it('never joins inside a word, and forgets a sentence after a minute', () => {
    let now = 0;
    const traces = new VoiceInTraces(() => now);
    traces.heard('chat');
    expect(traces.turn('wavechat').joined).toBe(false);
    now = HEARD_TTL_MS + 1;
    expect(traces.turn('chat').joined).toBe(false);
  });
  it('keeps a bounded number of sentences', () => {
    const traces = new VoiceInTraces();
    for (let i = 0; i < HEARD_KEPT + 5; i++) traces.heard(`line ${i}`);
    expect(traces.size).toBe(HEARD_KEPT);
  });
});

describe('the echoed trace (the page carries the transcribe result`s trace into its converse POST)', () => {
  it('the same sentence said twice in a minute gives 2 distinct traces, each turn joined exactly by its echo', () => {
    let now = 0;
    const traces = new VoiceInTraces(() => now);
    const first = traces.heard('wave at the chat');
    now = 20_000;
    const second = traces.heard('wave at the chat');
    expect(second).not.toBe(first);
    // By text alone the first turn would take the newest line (the second); the echo keeps each turn its own.
    expect(traces.turn('wave at the chat', first)).toEqual({ trace: first, joined: true, by: 'echo' });
    now = 30_000;
    expect(traces.turn('wave at the chat', second)).toEqual({ trace: second, joined: true, by: 'echo' });
    expect(new Set([first, second]).size).toBe(2);
  });
  it('the echo wins over the words: a turn whose text matches nothing still joins its echoed trace', () => {
    const traces = new VoiceInTraces();
    const t = traces.heard('nakama wave');
    expect(traces.turn('something the page reworded', t)).toEqual({ trace: t, joined: true, by: 'echo' });
    expect(traces.size).toBe(0);
  });
  it('an unknown, expired or malformed echo falls back to the text match, and TURN_UNJOINED only when both miss', () => {
    let now = 0;
    const traces = new VoiceInTraces(() => now);
    const t = traces.heard('hello there');
    expect(traces.turn('hello there', 't-000000000000')).toEqual({ trace: t, joined: true, by: 'text' });
    const old = traces.heard('later');
    now = HEARD_TTL_MS + 1;
    const miss = traces.turn('nothing heard', old);
    expect(miss.joined).toBe(false);
    expect(miss.by).toBe('none');
    expect(miss.trace).not.toBe(old);
    traces.heard('x');
    expect(traces.turn('x', { trace: 'not a string' }).by).toBe('text');
  });
  it('two sessions posting in reverse order both join by echo: B`s post never takes A`s waiting trace', () => {
    const traces = new VoiceInTraces();
    const a = traces.heard('turn left'), b = traces.heard('wave at chat');
    expect(traces.turn('wave at chat', b)).toEqual({ trace: b, joined: true, by: 'echo' });
    expect(traces.turn('turn left', a)).toEqual({ trace: a, joined: true, by: 'echo' });
    expect(traces.size).toBe(0);
  });
  it('the same sentence from two sessions, posted in reverse order, still gives each its own trace', () => {
    const traces = new VoiceInTraces();
    const a = traces.heard('hello'), b = traces.heard('hello');
    expect(traces.turn('hello', b)).toEqual({ trace: b, joined: true, by: 'echo' });
    expect(traces.turn('hello', a)).toEqual({ trace: a, joined: true, by: 'echo' });
  });
  it('an echo forgets the earlier finals of its thought, as the text join does', () => {
    const traces = new VoiceInTraces();
    traces.heard('yes'); const last = traces.heard('do it');
    expect(traces.turn('yes do it', last).by).toBe('echo');
    expect(traces.size).toBe(0);
  });
});
