/**
 * The note template (notebook markdown): a note the companion writes is a title, then its sections;
 * the spoken words are content inside a section, never the shape. One place: `template.ts`.
 */
import { describe, expect, it } from 'vitest';
import { addEntry, isTemplated, noteTitle, noteWords, renderNote, TEMPLATE_SECTIONS } from './template.js';

const FRONT = '---\ntype: notebook-note\ncreated: 2026-11-14T18:03\nby: voice\n---\n';

describe('noteTitle', () => {
  it('is the note name, without its folder, with the first letter up', () => {
    expect(noteTitle('games/game-idea')).toBe('Game idea');
    expect(noteTitle('streaming idea')).toBe('Streaming idea');
    expect(noteTitle('notes/2026-11-14 1803')).toBe('2026-11-14 1803');
  });
});

describe('renderNote', () => {
  it('a new note: header, title, the Note section with the words, the Heard section with what was said', () => {
    const text = renderNote({ front: FRONT, path: 'games/zelda', text: 'I like the water temple.', said: '"remember I like the water temple"' });
    expect(text).toBe([
      '---', 'type: notebook-note', 'created: 2026-11-14T18:03', 'by: voice', '---',
      '# Zelda', '',
      `## ${TEMPLATE_SECTIONS.note}`, '', 'I like the water temple.', '',
      `## ${TEMPLATE_SECTIONS.heard}`, '', 'said: "remember I like the water temple"', '',
    ].join('\n'));
  });

  it('spoken lines that look like markdown stay content: a heading or rule in the words never becomes a section', () => {
    const text = renderNote({ front: FRONT, path: 'x', text: '# not a title\n---\n## nope', said: '"## nope"' });
    expect(text.match(/^#{1,2} /gm)).toEqual(['# ', '## ', '## ']);
    expect(text).toContain('\\# not a title');
    expect(text).toContain('\\## nope');
    expect(text).toContain('\\---');
  });

  it('a change keeps the old title and records when, by whom and the yes', () => {
    const old = `${FRONT}# My own title\n\n## Note\n\nold words\n`;
    const text = renderNote({ front: FRONT, path: 'streaming idea', text: 'War Dogs at 9 PM.', said: '"yes"', old, changed: '2026-11-14 18:05 (voice)' });
    expect(text).toContain('# My own title\n');
    expect(text).toContain(`## ${TEMPLATE_SECTIONS.changed}\n\nchanged: 2026-11-14 18:05 (voice)\nsaid: "yes"\n`);
    expect(text).not.toContain('old words');
  });

  it('a change on an old note with no title gets the title from its name', () => {
    const text = renderNote({ front: FRONT, path: 'streaming idea', text: 'New.', said: '"yes"', old: `${FRONT}First-stream ideas.`, changed: '2026-11-14 18:05 (voice)' });
    expect(text.startsWith(`${FRONT}# Streaming idea\n`)).toBe(true);
  });
});

describe('addEntry', () => {
  const line = '- 2026-11-14 18:03 (voice): more\n  said: "add more"\n';
  it('a templated note gets its Added section once, then lines under it', () => {
    const first = addEntry(renderNote({ front: FRONT, path: 'z', text: 't', said: '"s"' }), line);
    expect(first).toContain(`## ${TEMPLATE_SECTIONS.added}\n\n${line}`);
    const second = addEntry(first, line);
    expect(second.split(`## ${TEMPLATE_SECTIONS.added}`).length).toBe(2);
    expect(second.endsWith(`${line}${line}`)).toBe(true);
  });
  it('an old note is appended to exactly as before: no heading is added to it', () => {
    expect(addEntry('first line', line)).toBe(`first line\n${line}`);
    expect(addEntry('first line\n', line)).toBe(`first line\n${line}`);
    expect(addEntry('', line)).toBe(line);
    expect(isTemplated('first line')).toBe(false);
  });
});

describe('noteWords', () => {
  it('a templated note gives its Note section, escapes undone; an old note its text up to said:', () => {
    expect(noteWords(renderNote({ front: FRONT, path: 'p', text: 'take the pizza out\n# hot', said: '"s"' }))).toBe('take the pizza out\n# hot');
    expect(noteWords(`${FRONT}take the pizza out\n\nsaid: "s"\n`)).toBe('take the pizza out');
  });
});
