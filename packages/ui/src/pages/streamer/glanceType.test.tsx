import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { GlanceTiles } from './GlanceTiles.tsx';

// At a glance holds the AI as its own group next to Daemon, and keeps one
// type standard on the kit's text rules: real h3 headings, hint labels, body values, nothing louder than a heading.
const html = renderToStaticMarkup(<GlanceTiles daemon="connected" data={{}} ai={<section aria-label="AI"><h3 className="type-subheader">AI</h3></section>} />);

it('puts the AI group right after Daemon', () => {
  const titles = [...html.matchAll(/<h3 class="([^"]+)">([^<]+)<\/h3>/g)].map((m) => m[2]);
  expect(titles).toEqual(['Platforms', 'Chat lines', 'Daemon', 'AI', 'OBS sources', 'Companion build']);
});

it('every group title is a real h3 heading in the subheader role, and nothing is small grey caps', () => {
  for (const m of html.matchAll(/<h3 class="([^"]+)">/g)) expect(m[1]).toBe('type-subheader');
  expect(html).not.toMatch(/uppercase|text-eyebrow|tracking-wider/);
});

it('labels are hints, values are body text, and no size or colour is set beside a role', () => {
  const labels = [...html.matchAll(/<dt class="([^"]+)">/g)].map((m) => m[1]!);
  const values = [...html.matchAll(/<dd class="([^"]+)">/g)].map((m) => m[1]!);
  expect(labels.length).toBeGreaterThan(0);
  for (const c of labels) expect(c.split(' ').filter((x) => x.startsWith('type-') || x.startsWith('text-'))).toEqual(['type-hint']);
  for (const c of values) expect(c.split(' ').filter((x) => x.startsWith('type-') || x.startsWith('text-'))).toEqual(['type-body']);
  for (const file of ['./GlanceTiles.tsx', './glanceParts.tsx', './panels/AiPanel.tsx']) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    expect(source).not.toMatch(/text-(?:xs|sm|base|lg|xl|\[|caption|eyebrow|card-title|body\b)|text-ink|#[0-9a-f]{3,6}\b/i);
  }
});
