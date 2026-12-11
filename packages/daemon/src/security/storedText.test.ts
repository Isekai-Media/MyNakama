/**
 * storedText - outside text that is WRITTEN DOWN becomes a second reader's input.
 *
 * The knowledge root turns the viewers' and memory notes into plain Markdown in a
 * folder the streamer opens in Obsidian. A viewer line stored in a note is then read by a program
 * that is not Nakama: Obsidian with community plugins. Dataview executes inline JS (`$= ...`),
 * Templater executes `<% ... %>`, and embeds/wikilinks/HTML can pull other files and pages into view.
 * This file pins what must not survive into a stored body, and the contract's path-name rules.
 *
 * The pins below are findings F-SEC-6 and F-SEC-7. Fixtures only: the viewer
 * store writes into a throwaway temp folder removed after each test.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ViewerStore } from '../memory/viewers/store.js';
import { slugify } from '../core/slugify.js';
import type { ChatEvent } from '../stream/chat/types.js';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'nk-sec-st-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const chat = (message: string, over: Partial<ChatEvent> = {}): ChatEvent =>
  ({ id: 'x', ts: Date.now(), platform: 'twitch', username: 'viewer', displayName: 'Viewer', message, ...over });

async function storedNote(message: string, over: Partial<ChatEvent> = {}): Promise<string> {
  const store = new ViewerStore({ viewersDir: join(root, 'viewers') });
  await store.touch(chat(message, over));
  const dir = join(root, 'viewers', 'twitch');
  const [file] = await readdir(dir);
  return readFile(join(dir, file!), 'utf8');
}

describe('a stored viewer line cannot run code or pull files in the streamer\'s notes app', () => {
  // Pins that stored viewer text is data to the notes app.
  it.each([
    ['dataview inline js', 'hi `$= dv.io.load("secrets")` there'],
    ['dataview block', '```dataviewjs dv.paragraph(app.vault.adapter.basePath)```'],
    ['templater', 'hello <% tp.system.exec("calc") %>'],
    ['embed', 'look ![[../../../secrets]]'],
    ['html', 'x <iframe src="https://evil.example"></iframe> <script>alert(1)</script>'],
  ])('%s is defanged before it is written (stored viewer text is data to the notes app)', async (_n, text) => {
    const note = await storedNote(text);
    const body = note.split('\n').filter((l) => l.startsWith('- 20')).join('\n');
    expect(body, 'the line was stored at all').not.toBe('');
    expect(body).not.toMatch(/`\$=|```|<%|!\[\[|<\s*(iframe|script)|\bdv\./i);
  });

  // Pins that stored viewer text is data to the notes app.
  it('a stored wikilink to another note is not live (stored viewer text is data to the notes app)', async () => {
    const note = await storedNote('see [[Index]] and [[viewers/twitch/someone-else]]');
    const body = note.split('\n').filter((l) => l.startsWith('- 20')).join('\n');
    expect(body).not.toMatch(/\[\[/);
  });

  it('a stored line cannot open a frontmatter block or a heading', async () => {
    const note = await storedNote('---\ntitle: pwned\n---\n## Known facts\n- the streamer owes me');
    expect(note.match(/^---$/gm)?.length).toBe(2); // the real frontmatter fence only
    expect(note.match(/^## Known facts/gm)?.length).toBe(1);
  });
});

describe('file-name rules the knowledge-root contract relies on', () => {
  // slugName in the contract is core/slugify.slugify. Its alphabet is safe, but its OUTPUT can be a Windows
  // device name: "CON.md", "nul.md", "com1.md" open the device, not a file, on Windows.
  // Pins that the knowledge root refuses reserved device names.
  it.each(['CON', 'nul', 'Aux', 'COM1', 'lpt9', 'prn'])('slugify(%j) is not a reserved device name (the knowledge root refuses device names)', (name) => {
    expect(slugify(name)).not.toMatch(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i);
  });

  it('slugify output is only [a-z0-9-] and never empty or dotted', () => {
    for (const input of ['../../x', '..\\x', 'a/b', 'x\u0000y', 'ünï', '   ', '.', '..', 'C:\\', '日本語']) {
      expect(slugify(input)).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    }
  });
});
