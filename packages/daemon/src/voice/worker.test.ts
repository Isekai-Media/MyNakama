import { describe, expect, it } from 'vitest';
import { workerLine } from './worker.js';

/**
 * 2026-11-12: every reply holding a closing curly quote killed the speech connection. A Voice Library
 * worker runs under `python -I`, which reads a piped stdin as cp1252 with surrogateescape: the UTF-8 byte 0x9D
 * of U+201D becomes a lone surrogate, Pocket fails on it, and the listen player drops with the mic.
 */
describe('the line the daemon writes to a voice worker', () => {
  const text = 'Send “quest” — let’s go \u{1F409} café';
  it('is pure ASCII, so the worker decodes it the same under any console code page', () => {
    const line = workerLine({ id: 7, method: 'synth', params: { text } });
    expect(line.endsWith('\n')).toBe(true);
    expect([...line].every(c => c.charCodeAt(0) < 0x80)).toBe(true);
    // The byte that broke the connection: no 0x9D can reach the pipe.
    expect(Buffer.from(line, 'utf8').includes(0x9d)).toBe(false);
  });
  it('carries every character back intact through JSON', () => {
    const line = workerLine({ id: 7, method: 'synth', params: { text } });
    expect(JSON.parse(line)).toEqual({ id: 7, method: 'synth', params: { text } });
  });
  it('decoded as cp1252 (what python -I reads), the escaped line still parses to the same text', () => {
    const line = workerLine({ id: 1, method: 'synth', params: { text } });
    const asPythonReadsIt = new TextDecoder('windows-1252').decode(Buffer.from(line, 'utf8'));
    expect(JSON.parse(asPythonReadsIt).params.text).toBe(text);
  });
});
