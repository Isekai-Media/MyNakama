/** The timeline entry's speaker: the companion's lines and the person's read in two theme colours. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TimelineEntry } from './Timeline.tsx';

describe('the timeline, who said it', () => {
  const kind = { label: 'chat', icon: 'chat' as const, tone: 'idle' as const };
  // Only the speaker's name is colour coded; the words keep the normal text colour.
  it('the companion and the person read in two theme colours on the name only; the words are the normal text colour', () => {
    const companion = renderToStaticMarkup(<TimelineEntry time="t" dateTime="d" who="Tovar" kind={kind} text="hi" speaker="companion" />);
    const person = renderToStaticMarkup(<TimelineEntry time="t" dateTime="d" who="Sam" kind={kind} text="hello" speaker="person" />);
    expect(companion.split('text-speaker-companion').length - 1).toBe(1);
    expect(companion).toContain('text-body font-semibold text-speaker-companion break-all">Tovar<');
    expect(companion).toContain('text-body text-ink break-words whitespace-pre-wrap">hi<');
    expect(companion).not.toContain('text-speaker-person');
    expect(person.split('text-speaker-person').length - 1).toBe(1);
    expect(person).toContain('text-body font-semibold text-speaker-person break-all">Sam<');
    expect(person).toContain('text-body text-ink break-words whitespace-pre-wrap">hello<');
    expect(companion).toContain('data-speaker="companion"');
  });
  it('with no speaker an entry reads exactly as before', () => {
    const plain = renderToStaticMarkup(<TimelineEntry time="t" dateTime="d" who="Sam" kind={kind} text="hello" />);
    expect(plain).not.toContain('speaker');
    expect(plain).toContain('text-body font-semibold text-ink break-all');
    expect(plain).toContain('text-body text-ink break-words');
  });
});
