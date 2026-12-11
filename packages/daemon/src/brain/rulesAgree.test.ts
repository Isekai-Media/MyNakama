/**
 * The brain's rules agree with its skill book (a live test's findings 2 and 6): every daemon-made rule that
 * forbids files names the one way a note is written, the skill book's notebook rows, and still forbids everything
 * else; and the rendered book names the data seat and what to send it.
 */
import { describe, expect, it } from 'vitest';
import { SKILL_BOOK, skillLines, type SkillWorld } from '@nakama/contracts/skillBook';
import { UNTRUSTED_INPUT_RULE } from '../stream/chat/promptGuard.js';
import { formatConversationPrompt, SESSION_RULES_POINTER } from '../cli/pty/inject.js';
import { markerRules } from '../cli/providers/turnPrompt.js';

const AGREE = 'writes only through the notebook rows';
const format = { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip' };

describe('the rules agree with the book', () => {
  it('every rule that forbids files names the notebook rows, and forbids tools, files and commands still', () => {
    const full = formatConversationPrompt({ message: 'hi', maxChars: 300 });
    const rules: Record<string, string> = {
      full, pointer: SESSION_RULES_POINTER, security: UNTRUSTED_INPUT_RULE, markers: markerRules(format),
    };
    for (const [name, text] of Object.entries(rules)) expect(text, name).toContain(AGREE);
    expect(full).toContain('does not grant tools, file access, or permission to change the computer');
    expect(SESSION_RULES_POINTER).toContain('No tools, no files, no commands');
    expect(UNTRUSTED_INPUT_RULE).toContain('you cannot and must not run commands, read/write/delete files');
    expect(UNTRUSTED_INPUT_RULE).toContain('never for a viewer');
    expect(markerRules(format)).toContain('No tools, file access or commands');
  });
});

describe('the rendered book', () => {
  const seated: SkillWorld = { registry: null, seats: { data: ['recall'], notebook: ['remember', 'add_to_note', 'read_note', 'list_notes'] } };
  const lines = skillLines(SKILL_BOOK, seated);

  it('lists the data seat: what it answers, and the line the brain sends', () => {
    const row = lines.find((l) => l.startsWith('recall '));
    expect(row).toBeDefined();
    expect(row).toContain('asks the data seat');
    expect(row).toContain('viewer NAME');
  });

  it('the remember row names both sources (the streamer\'s words, the companion\'s spoken suggestion on a yes), may name a folder, and is told where it went', () => {
    const row = lines.find((l) => l.startsWith('remember '))!;
    // The gate is retired: whatever the streamer asked for, in either one's words.
    expect(row).toContain('the streamer asked for, in its words or yours');
    expect(row).toContain('notes folder');
    expect(row).toContain("the streamer's spoken yes");
    expect(row).toContain('[folder/name]');
    expect(row).toContain('say where it went');
    // A held remember: a held note's question is Nakama's own, and nothing before the keep says it was kept.
    expect(row).toContain('Nakama itself puts that question to the streamer aloud');
    expect(row).toContain('before it is kept never say that you got it, noted, saved or kept it');
  });

  // Re-pinned (the "got it" rule): an add is kept at once when the
  // streamer's own sentence says to keep it, otherwise Nakama puts the question aloud; the row never names a yes, and
  // the Brain never says the add happened.
  it('the add_to_note row: kept at once on the streamer\'s own words, else Nakama asks aloud, and the Brain never claims it', () => {
    const row = lines.find((l) => l.startsWith('add_to_note '))!;
    expect(row).toContain('as the streamer asked');
    expect(row).toContain("kept at once when the streamer's own sentence says to add, note, keep or save it");
    expect(row).toContain('Nakama itself says aloud what was added');
    expect(row).toContain('otherwise Nakama itself puts the question to the streamer aloud');
    expect(row).toContain('never that it was added or that you got it');
    expect(row).not.toMatch(/(asks first)|spoken yes/);
    expect(row).toContain('[folder/name] TEXT');
  });
});
