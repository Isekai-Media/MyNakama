import { describe, expect, it } from 'vitest';
import { noteBlocks } from './notes.ts';

describe('noteBlocks', () => {
  it('turns a note into calm blocks: headings, list items, quotes, paragraphs; wikilinks as plain names', () => {
    expect(noteBlocks('# Sam\n\nLoves tea.\n\n## Links\n- [[games/celeste]]\n- 2026-10-16: Chatted once.\n> Mo')).toEqual([
      { kind: 'heading', text: 'Sam' },
      { kind: 'paragraph', text: 'Loves tea.' },
      { kind: 'subheading', text: 'Links' },
      { kind: 'item', text: 'celeste' },
      { kind: 'item', text: '2026-10-16: Chatted once.' },
      { kind: 'quote', text: 'Mo' },
    ]);
  });

  it('never passes markup through: angle brackets stay text', () => {
    expect(noteBlocks('<img src=x onerror=alert(1)>')).toEqual([{ kind: 'paragraph', text: '<img src=x onerror=alert(1)>' }]);
  });
});
