/** Pure helpers for the Memories page: a note's text as calm blocks. Nothing is rendered as HTML:
 *  every block is plain text React escapes. */

const NOTE_EXT = '.md';

export type NoteBlock = { kind: 'heading' | 'subheading' | 'item' | 'quote' | 'paragraph'; text: string };

/** `[[people/sam]]` reads as "sam". */
const plain = (text: string) => text.replace(/\[\[([^\]]+)\]\]/g, (_m, target: string) => target.split('/').pop()!.replace(NOTE_EXT, ''));

export function noteBlocks(body: string): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('## ')) blocks.push({ kind: 'subheading', text: plain(line.slice(3)) });
    else if (line.startsWith('# ')) blocks.push({ kind: 'heading', text: plain(line.slice(2)) });
    else if (line.startsWith('- ')) blocks.push({ kind: 'item', text: plain(line.slice(2)) });
    else if (line.startsWith('> ') || line === '>') blocks.push({ kind: 'quote', text: plain(line.slice(2)) });
    else blocks.push({ kind: 'paragraph', text: plain(line) });
  }
  return blocks;
}
