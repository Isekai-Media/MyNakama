import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpokenReplyRow, STRIP_ROW_AI_LABEL } from './SpokenReplyRow.tsx';
import type { StripReply } from './spokenStrip.ts';

const reply = (over: Partial<StripReply> = {}): StripReply => ({
  replyId: 'r', personaId: 'p', source: 'alert', startedAt: 1,
  phrases: [{ phraseIndex: 0, text: 'first' }, { phraseIndex: 1, text: 'second' }], ...over,
});
const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const importsOf = (name: string) => [...source(name).matchAll(/from '([^']+)'|^import '([^']+)'/gm)].map(match => match[1] ?? match[2]);

describe('the shared row, for a second reader', () => {
  it('renders on its own: no router, no store, no desk page around it', () => {
    const html = renderToStaticMarkup(<SpokenReplyRow reply={reply()} name="Tovar" latest />);
    expect(html).toContain('Tovar');
    expect(html).toContain(`>${STRIP_ROW_AI_LABEL}<`);
    expect(html).toContain('data-latest="true"');
    expect(html.match(/data-phrase=/g)).toHaveLength(2);
    expect(html.indexOf('first')).toBeLessThan(html.indexOf('second'));
  });
  it('renders a hostile name and a hostile line as text', () => {
    const html = renderToStaticMarkup(<SpokenReplyRow latest={false} name="<img src=x onerror=alert(1)>"
      reply={reply({ phrases: [{ phraseIndex: 0, text: '<script>alert(1)</script>' }] })} />);
    expect(html).not.toMatch(/<img|<script/);
    expect(html).toContain('&lt;img');
    expect(html).toContain('&lt;script&gt;');
  });
  it('imports nothing of the desk page: only the contract, the reducer\'s types and its own sheet', () => {
    expect(importsOf('./SpokenReplyRow.tsx').sort()).toEqual(['../../api/utterance.ts', './spokenReplyRow.css', './spokenStrip.ts', 'react']);
  });
  it('carries its own sheet, on theme tokens only, and scoped to itself', () => {
    const css = source('./spokenReplyRow.css');
    const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{[^}]*\}/g, '\n').split(/[\n,]/).map(s => s.trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector).toMatch(/^\.spoken-reply/);
    expect(css).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });
  it('the desk\'s own sheet no longer holds the row', () => {
    expect(source('./chatWindow.css')).not.toContain('reply');
  });
});

describe('the shared reducer, for a second reader', () => {
  it('lives in its own module and needs no React, store or desk page', () => {
    expect(importsOf('./spokenStrip.ts').sort()).toEqual(['../../api/utterance.ts', '@nakama/contracts/chatText']);
  });
});
