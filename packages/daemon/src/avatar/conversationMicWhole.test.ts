/**
 * The brain is SENT the streamer's whole spoken line (a long line was once cut short): pinned on the prompt the real
 * `ConversationService` hands the pool, in both forms, after the real layer check. Nothing between the layer and the
 * pool is mocked, because the first fix stopped at the route and the formatter cut the sentence back to chat's 500.
 */
import { describe, expect, it } from 'vitest';
import { ConversationService } from './conversation.js';
import { MAX_CHARS } from '../stream/chat/promptGuard.js';
import { check } from '../security/layer/check.js';
import { MIC_PROMPT_MAX_CHARS, readSecurityLayerConfig } from '../security/layer/contract.js';
import { conversationPaste } from '../cli/providers/conversation/paste.js';
import { formatConversationPrompt } from '../cli/pty/inject.js';

const MARKERS = { open: '<<SAY>>', close: '<<END>>', skip: '<<SKIP>>' };
const TAIL = ' and that is the end of my thought';
const spokenLine = (n: number): string => 'so I was saying that the dragon should fly over the lake '.repeat(Math.ceil(n / 50)).slice(0, n - TAIL.length) + TAIL;

/** One spoken turn through the real layer and the real service; returns both prompt forms the pool was handed. */
async function turn(text: string, context: string | null = null): Promise<{ full: string; brief: string }> {
  let sent: { full: string; brief: string } | undefined;
  const svc = new ConversationService({
    pool: {
      submit: async (_role: string, prompt: { full: string; brief: string }) => { sent = prompt; return { ok: true, reply: 'mm', ms: 1 }; },
      responseMarkers: () => MARKERS,
    } as never,
    speak: () => {}, thinking: () => {}, fillerAcks: () => false, context: async () => context,
  });
  const decision = check({ channel: 'mic', text, sender: { role: 'streamer' }, markers: [MARKERS.open, MARKERS.close, MARKERS.skip] }, readSecurityLayerConfig({}));
  if (decision.kind !== 'allow') throw new Error('the layer did not allow the line');
  await svc.converse(decision.text);
  return sent!;
}
const FORMS = ['full', 'brief'] as const;

describe('a spoken line longer than chat’s cut reaches the brain whole', () => {
  it.each(FORMS)('the %s prompt holds the whole sentence, its end included', async (form) => {
    const line = spokenLine(1_800);
    const prompt = (await turn(line))[form];
    expect(prompt).toContain(line);
    expect(prompt).toContain(`${TAIL}\n\n`);
  });

  it.each(FORMS)('the %s prompt still cuts a stream-context line at chat’s cap', async (form) => {
    const prompt = (await turn(spokenLine(1_800), `Stream summary: ${'c'.repeat(900)}`))[form];
    expect(prompt).toContain(`${'c'.repeat(MAX_CHARS - 'Stream summary: '.length)}…`);
    expect(prompt).not.toContain('c'.repeat(MAX_CHARS));
  });
});

describe('the brain’s copy is bounded as it is SENT, so the turn always fits the paste', () => {
  it.each(FORMS)('%s: a line past the cap is cut at the cap', async (form) => {
    const prompt = (await turn(spokenLine(MIC_PROMPT_MAX_CHARS + 2_000)))[form];
    const sentence = prompt.slice(prompt.indexOf(']: ') + 3, prompt.indexOf('\n\n'));
    expect(sentence).toHaveLength(MIC_PROMPT_MAX_CHARS + 1);
    expect(sentence.endsWith('…')).toBe(true);
  });

  it.each(FORMS)('%s: the worst case (every character escapes to five, and so does the context) still pastes', async (form) => {
    // Two context lines, each cut at chat's cap and then escaped; a cap-length sentence of nothing but "&".
    const context = `Stream summary: ${'&'.repeat(900)}\nChat right now: ${'&'.repeat(900)}`;
    const prompt = (await turn('&'.repeat(MIC_PROMPT_MAX_CHARS), context))[form];
    const sentence = prompt.slice(prompt.indexOf(']: ') + 3, prompt.indexOf('\n\n'));
    expect(sentence.length).toBeLessThanOrEqual(MIC_PROMPT_MAX_CHARS + 1);
    expect(sentence).toMatch(/^(?:&amp;)+…$/); // cut between entities, never inside one
    expect(() => conversationPaste(prompt, 'linux')).not.toThrow();
  });
});

describe('a cut never splits a character (a lone surrogate would fail the whole turn at the paste)', () => {
  const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
  const RULES = ['full', 'session'] as const;

  it.each(RULES)('%s: the reviewer’s input, cut after escaping, through the real formatter and the real paste', (rules) => {
    // 3,998 units fit the cap; the escaped "&" pushes the emoji's two halves to either side of it.
    const message = '&' + 'a'.repeat(3994) + '\u{1F600}' + 'z';
    const prompt = formatConversationPrompt({ message, messageMaxChars: MIC_PROMPT_MAX_CHARS, maxChars: 300, markers: MARKERS, rules });
    expect(prompt).not.toMatch(LONE_SURROGATE);
    expect(() => conversationPaste(prompt, 'linux')).not.toThrow();
    expect(prompt).toContain(`&amp;${'a'.repeat(3994)}…\n\n`);
  });

  it.each(FORMS)('%s: an emoji astride the sanitizer’s own raw cut, through the layer, the service and the paste', async (form) => {
    const prompt = (await turn('a'.repeat(MIC_PROMPT_MAX_CHARS - 1) + '\u{1F600}' + ' and more'))[form];
    expect(prompt).not.toMatch(LONE_SURROGATE);
    expect(() => conversationPaste(prompt, 'linux')).not.toThrow();
    // The layer cut it to 3,999 letters and "…"; the formatter's own pass folds that mark to dots (NFKC) and cuts
    // again, so only the letters and a closing mark are pinned here, and that no half of the emoji is left.
    const sentence = prompt.slice(prompt.indexOf(']: ') + 3, prompt.indexOf('\n\n'));
    expect(sentence.startsWith('a'.repeat(MIC_PROMPT_MAX_CHARS - 1))).toBe(true);
    expect(sentence.slice(MIC_PROMPT_MAX_CHARS - 1)).toMatch(/^\.{0,3}…?$/);
    expect(sentence.length).toBeLessThanOrEqual(MIC_PROMPT_MAX_CHARS + 1);
  });

  it('an emoji astride the streamer’s own lower limit (the layer’s cap) is dropped whole', () => {
    const d = check({ channel: 'mic', text: 'a'.repeat(199) + '\u{1F600}' + ' and more', sender: { role: 'streamer' }, markers: [] }, readSecurityLayerConfig({ mic: { maxChars: 200 } }));
    expect(d).toEqual({ kind: 'allow', text: `${'a'.repeat(199)}…` });
  });

  it('an emoji that ends exactly at the cap is kept', async () => {
    const line = 'a'.repeat(MIC_PROMPT_MAX_CHARS - 2) + '\u{1F600}';
    expect((await turn(line + ' and more')).full).toContain(`${line}…\n\n`);
  });
});
