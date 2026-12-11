/** Outside text written into a note is data to the streamer's notes app (finding F-SEC-6): no inline code or fences,
 *  wikilinks or embeds, HTML tags, template tags, Dataview inline forms or line breaks survive; the words stay. */
import { expect, it } from 'vitest';
import { markdownSafe } from './markdownSafe.js';

const LIVE = /`|\[\[|\]\]|!\[\[|<|>|\$=|\bdv\.|\r|\n/;

it.each([
  ['dataview inline js', 'hi `$= dv.io.load("secrets")` there'],
  ['dataview block', '```dataviewjs dv.paragraph(app.vault.adapter.basePath)```'],
  ['templater', 'hello <% tp.system.exec("calc") %>'],
  ['embed', 'look ![[../../../secrets]]'],
  ['html', 'x <iframe src="https://evil.example"></iframe> <script>alert(1)</script>'],
  ['wikilink', 'see [[Index]] and [[viewers/twitch/someone-else]]'],
  ['nested brackets', '[[[[Index]]]] ![[[x]]]'],
  ['line breaks', '---\ntitle: pwned\r\n---\n## heading'],
])('%s is neutralised', (_name, text) => {
  expect(markdownSafe(text)).not.toMatch(LIVE);
});

it('the words stay readable', () => {
  expect(markdownSafe('see [[Index]] now')).toBe('see [Index] now');
  expect(markdownSafe('hello <% tp %> `code` $=x dv.io')).toBe('hello &lt;% tp %&gt; \'code\' $ =x dv .io');
  expect(markdownSafe('line one\nline two')).toBe('line one line two');
  expect(markdownSafe('plain words stay exactly as they are')).toBe('plain words stay exactly as they are');
});

it('control characters go, and nothing outside text-shaped input is invented', () => {
  expect(markdownSafe('a\u0000b\u0007c')).toBe('a b c');
  expect(markdownSafe('')).toBe('');
});
