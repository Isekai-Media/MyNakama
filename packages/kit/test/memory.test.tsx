/** memory-slice: what the Memory screen's components promise, rendered to markup (no DOM, no daemon). */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SearchField, TextLink, Timeline, TimelineDay, TimelineEntry } from '../src/index.ts';

const kind = { label: 'chat', icon: 'chat' as const, tone: 'idle' as const };

describe('the timeline', () => {
  it('shows when, who, the kind in words and the words, with a machine time', () => {
    const html = renderToStaticMarkup(
      <Timeline label="A stream">
        <TimelineDay label="Tue 18 Nov 2026" />
        <TimelineEntry time="12:03" dateTime="2026-11-18T12:03:00.000Z" who="Sam" kind={kind} text="hello" />
      </Timeline>,
    );
    expect(html).toContain('aria-label="A stream"');
    expect(html).toContain('role="separator"');
    expect(html).toContain('Tue 18 Nov 2026');
    expect(html).toContain('<time dateTime="2026-11-18T12:03:00.000Z"');
    for (const s of ['12:03', '>Sam<', '>chat<', '>hello<']) expect(html).toContain(s);
  });

  it('draws markup in a name or the words as text, never as an element or a link', () => {
    const html = renderToStaticMarkup(<TimelineEntry time="t" dateTime="d" who="<i>Sam</i>" kind={kind} text={'<a href="https://x.example">x</a> <img src=x onerror=alert(1)>'} />);
    expect(html).toContain('&lt;i&gt;Sam&lt;/i&gt;');
    expect(html).not.toMatch(/<(i|a|img)[\s>]/);
    expect(html).not.toMatch(/<[a-z][^>]*\s(href|src|on\w+)=/); // no attribute was made from the text
  });

  it('a hidden line shows its mark and no name; a cross-stream list names the stream', () => {
    const hidden = renderToStaticMarkup(<TimelineEntry time="t" dateTime="d" who="" kind={kind} text="" marks={['hidden', 'test']} />);
    expect(hidden).toContain('>hidden<');
    expect(hidden).toContain('>test<');
    expect(hidden).not.toContain('font-semibold text-ink');
    expect(renderToStaticMarkup(<TimelineEntry time="t" dateTime="d" who="Sam" kind={kind} text="x" stream="no stream" />)).toContain('no stream');
  });
});

describe('the search field and the text link', () => {
  it('the search field is labelled and shows its value', () => {
    const html = renderToStaticMarkup(<SearchField label="Find a viewer by name" value="Sam" onChange={() => undefined} />);
    expect(html).toContain('type="search"');
    expect(html).toContain('aria-label="Find a viewer by name"');
    expect(html).toContain('value="Sam"');
  });

  it('the text link carries its address and its words', () => {
    const html = renderToStaticMarkup(<TextLink href="/memory">Open</TextLink>);
    expect(html).toContain('href="/memory"');
    expect(html).toContain('>Open<');
    expect(html).not.toContain('target=');
  });

  it('an external text link opens a new tab with no referrer', () => {
    const html = renderToStaticMarkup(<TextLink href="https://example.com/help" external title="Opens the help">Help</TextLink>);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer"');
    expect(html).toContain('title="Opens the help"');
  });
});
