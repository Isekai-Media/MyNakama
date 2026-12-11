/**
 * What a Claude CLI's own record says about its tools, judged row by row: the check the conversation session was
 * built with, lifted out so the terminal roles (chat, data, analyst) are held to it too. A row that declares a tool,
 * calls one, carries a tool's result, belongs to a helper agent, or sends a request on a tool list the record never
 * stated is a stop. The rows carry the fields a live Claude Code 2.1.322 record has, with made-up values.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeToolSurface, NO_LIST, NO_REQUEST } from './toolSurface.js';

const shape = (tools: unknown = [], hash = 'h1') => ({ type: 'api-request-shape', shapeHash: hash, shape: { system: [], tools } });
const request = (id: string, hash = 'h1') => ({ type: 'api-request', id, shapeHash: hash, params: {} });
const says = (ref?: string) => ({ type: 'assistant', uuid: 'a', ...(ref ? { requestRef: ref } : {}), message: { content: [{ type: 'text', text: 'made up' }] } });

describe('a healthy record', () => {
  it('an empty tool list and a request on it are no stop, and the request then vouches for an answer once', () => {
    const surface = new ClaudeToolSurface();
    expect(surface.seen).toBe(false);
    for (const row of [shape(), request('q1'), says('q1'), { type: 'system', subtype: 'turn_duration' }, { type: 'mode' }]) expect(surface.judge(row)).toBeUndefined();
    expect(surface.seen).toBe(true);
    expect(surface.vouches(['q1'])).toBe(true);
    surface.consume(['q1']);
    expect(surface.vouches(['q1'])).toBe(false);
  });

  it('a request may be read before anything else of its turn: it is matched by id, never by order', () => {
    const surface = new ClaudeToolSurface();
    surface.judge(shape());
    surface.judge(request('early'));
    expect(surface.vouches(['early'])).toBe(true);
    expect(surface.vouches(['early', undefined])).toBe(false);
    expect(surface.vouches(['other'])).toBe(false);
    expect(surface.vouches([])).toBe(true); // nothing to vouch for
  });
});

describe('a stop', () => {
  const stopOf = (...rows: object[]) => { const surface = new ClaudeToolSurface(); let stop; for (const row of rows) stop = surface.judge(row) ?? stop; return stop; };

  it('a declared tool, by name and never more than a few', () => {
    const stop = stopOf(shape([{ name: 'EndConversation' }, { name: 'mcp__claude-in-chrome__navigate' }, 'advisor']));
    expect(stop?.reason).toContain('its tool list holds tools Nakama does not know');
    expect(stop?.reason).toContain('EndConversation');
    expect(stop?.reason).toContain('mcp__claude-in-chrome__navigate');
    expect(stopOf(shape(Array.from({ length: 23 }, (_, i) => ({ name: `tool${i}` }))))?.reason).toContain('and 19 more');
  });

  it('a list that cannot be read, a request on a list never stated, a request that carries tools itself', () => {
    expect(stopOf(shape(null))?.reason).toContain('a tool list Nakama cannot read');
    expect(stopOf(shape(), request('q1', 'other'))?.reason).toContain('a request whose tool list is not in its record');
    expect(stopOf(request('q1'))?.reason).toContain('a request whose tool list is not in its record');
    expect(stopOf(shape(), { ...request('q1'), params: { tools: [{ name: 'Bash' }] } })?.reason).toContain('Bash');
  });

  it('a prompt snapshot that lists a tool, a tool call, a tool result, a helper agent\'s row', () => {
    expect(stopOf({ type: 'attachment', attachment: { type: 'prompt_snapshot', tools: [{ name: 'Read' }] } })?.reason).toContain('Read');
    const call = stopOf({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'SECRET WORDS FROM CHAT' } }] } });
    expect(call).toMatchObject({ reason: 'Claude called a tool (Bash), which Nakama does not allow.', what: 'a tool call', call: 'Bash' });
    expect(JSON.stringify(call)).not.toContain('SECRET');
    expect(stopOf({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } })?.what).toBe('a tool result row');
    expect(stopOf({ type: 'assistant', isSidechain: true, message: { content: [] } })?.what).toBe('a helper agent row');
  });
});

describe('an attached file (the @path hardening)', () => {
  const stopOf = (...rows: object[]) => { const surface = new ClaudeToolSurface(); let stop; for (const row of rows) stop = surface.judge(row) ?? stop; return stop; };
  /** The row Claude Code 2.1.323 wrote when an `@path` attached a text file (the at-mention probe's controls). */
  const fileRow = { type: 'attachment', isSidechain: false, attachment: { type: 'file', filename: 'C:\\Users\\streamer\\SECRET-NAME.txt', displayPath: 'SECRET-NAME.txt', content: { type: 'text', file: { content: 'CANARY WORD' } } } };

  it('a file attachment row is a stop, and the stop holds neither the path nor the content', () => {
    const stop = stopOf(shape(), request('q1'), fileRow);
    expect(stop).toEqual({ reason: 'Claude attached a file to a turn, which Nakama does not allow.', what: 'a file attachment row' });
    expect(JSON.stringify(stop)).not.toMatch(/SECRET|CANARY/);
  });

  it('every kind of attached thing is one: by its type`s name, or by the path it carries', () => {
    for (const type of ['image', 'directory', 'pdf_reference', 'mcp_resource', 'edited_text_file', 'compact_file_reference', 'File']) {
      expect(stopOf({ type: 'attachment', attachment: { type } })?.what, type).toBe('a file attachment row');
    }
    expect(stopOf({ type: 'attachment', attachment: { type: 'something_new', filename: 'x' } })?.what).toBe('a file attachment row');
    expect(stopOf({ type: 'attachment', attachment: { type: 'something_new', displayPath: 'x' } })?.what).toBe('a file attachment row');
  });

  it('an image or a document in a user row is one too (how an attached picture is recorded)', () => {
    const image = stopOf({ type: 'user', message: { content: [{ type: 'text', text: 'look' }, { type: 'image', source: { type: 'base64', data: 'SECRET' } }] } });
    expect(image).toEqual({ reason: 'Claude attached a file to a turn, which Nakama does not allow.', what: 'a file attachment row' });
    expect(stopOf({ type: 'user', message: { content: [{ type: 'document', source: {} }] } })?.what).toBe('a file attachment row');
  });

  it('the attachment rows every healthy session writes are no stop', () => {
    const healthy = ['environment', 'model', 'total_tokens_reminder', 'session_context', 'date', 'credential_org', 'instructions', 'deferred_tools_delta',
      'mcp_instructions_delta', 'skill_listing', 'agent_listing_delta', 'remote_session_change'];
    for (const type of healthy) expect(stopOf({ type: 'attachment', attachment: { type, files: [], text: 'x' } }), type).toBeUndefined();
    expect(stopOf({ type: 'attachment', attachment: { type: 'prompt_snapshot', tools: [] } })).toBeUndefined();
    expect(stopOf({ type: 'attachment' })).toBeUndefined();
    expect(stopOf({ type: 'user', message: { content: [{ type: 'text', text: 'a typed line' }] } })).toBeUndefined();
    expect(stopOf({ type: 'user', message: { content: 'a typed line with @notes.txt in it' } })).toBeUndefined();
  });
});

describe('releasing a block read off a terminal (it has no answer row to name its request)', () => {
  const markers = { open: '🎤 Reply:', skip: '🎤 Skip' };
  const answered = (ref: string, text: string) => ({ type: 'assistant', uuid: `a-${ref}`, requestRef: ref, message: { content: [{ type: 'text', text }] } });
  const reply = (ref: string) => answered(ref, '🎤 Reply:\nmade up\n🎤 End');
  const skip = (ref: string) => answered(ref, '🎤 Skip\n🎤 End');
  const fed = (...rows: object[]) => { const surface = new ClaudeToolSurface(); for (const row of rows) surface.judge(row); return surface; };

  it('needs a tool list stated, and a checked request whose own answer is of the block\'s kind', () => {
    const surface = new ClaudeToolSurface();
    expect(surface.release('reply', markers)?.reason).toBe(NO_LIST);
    surface.judge(shape());
    expect(surface.release('reply', markers)?.reason).toBe(NO_REQUEST);
    surface.judge(request('q1'));
    expect(surface.release('reply', markers)?.reason).toBe(NO_REQUEST); // a request with no answer yet vouches for nothing
    surface.judge(reply('q1'));
    expect(surface.release('reply', markers)).toBeUndefined();
    expect(surface.release('reply', markers)?.reason).toBe(NO_REQUEST); // that request is spent
  });

  it('a skip cannot spend a request that was answered with a reply, nor a reply one that was answered with a skip', () => {
    const surface = fed(shape(), request('q1'), reply('q1'));
    expect(surface.release('skip', markers)?.reason).toBe(NO_REQUEST);
    expect(surface.release('reply', markers)).toBeUndefined(); // and the refusal spent nothing
    const other = fed(shape(), request('q1'), skip('q1'));
    expect(other.release('reply', markers)?.reason).toBe(NO_REQUEST);
    expect(other.release('skip', markers)).toBeUndefined();
  });

  it('the review\'s sequence: an old skip painted again does not take the next turn\'s request', () => {
    const surface = fed(shape(), request('q1'), skip('q1'));
    expect(surface.release('skip', markers)).toBeUndefined();
    surface.judge(request('q2')); surface.judge(reply('q2'));
    expect(surface.release('skip', markers)?.reason).toBe(NO_REQUEST); // the repaint
    expect(surface.release('reply', markers)).toBeUndefined(); // the next turn's real answer
  });

  it('two skips on two turns are two; a request is spent together with every one read before it', () => {
    const surface = fed(shape(), request('q1'), skip('q1'), request('q2'), skip('q2'));
    expect(surface.release('skip', markers)).toBeUndefined();
    expect(surface.release('skip', markers)).toBeUndefined();
    expect(surface.release('skip', markers)?.reason).toBe(NO_REQUEST);
    const stale = fed(shape(), request('old'), answered('old', 'an answer with no markers at all'), request('q2'), reply('q2'));
    expect(stale.release('reply', markers)).toBeUndefined();
    expect(stale.vouches(['old'])).toBe(false); // the unmarked one before it went with it
  });

  it('the kind is the marker that comes first in the answer, over all of its rows; an answer with neither is no kind', () => {
    const both = fed(shape(), request('q1'), answered('q1', '🎤 Reply:\nI will not say 🎤 Skip\n🎤 End'));
    expect(both.release('skip', markers)?.reason).toBe(NO_REQUEST);
    expect(both.release('reply', markers)).toBeUndefined();
    const split = fed(shape(), request('q1'), answered('q1', 'thinking aloud, then '), answered('q1', '🎤 Skip 🎤 End'));
    expect(split.release('skip', markers)).toBeUndefined();
    expect(fed(shape(), request('q1'), answered('q1', 'no markers')).release('reply', markers)?.reason).toBe(NO_REQUEST);
  });

  it('an answer row for a request the record never checked vouches for nothing', () => {
    expect(fed(shape(), reply('never-requested')).release('reply', markers)?.reason).toBe(NO_REQUEST);
  });
});

describe('the Brain\'s file mode: its five file tools, each call judged at its path', () => {
  const top = mkdtempSync(join(tmpdir(), 'nakama-surface-'));
  afterAll(() => rmSync(top, { recursive: true, force: true }));
  const root = join(top, 'Notes', 'notebook');
  const shots = join(top, 'data', 'screenshots', 'obs');
  const cwd = join(top, 'data', 'personas', 'p1');
  for (const d of [root, shots, cwd]) mkdirSync(d, { recursive: true });
  const FIVE = ['Read', 'Write', 'Edit', 'Glob', 'Grep'].map((name) => ({ name }));
  const files = () => new ClaudeToolSurface({ folders: { notes: root, read: [shots] }, cwd });
  const use = (id: string, name: string, input: object) => ({ type: 'assistant', uuid: 'a', message: { content: [{ type: 'tool_use', id, name, input }] } });
  const result = (id: string) => ({ type: 'user', uuid: 'u', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });

  it('the five file tools are the one list it may hold; one more, or one fewer, is a stop; no list is still the other roles\' rule', () => {
    expect(files().judge(shape(FIVE))).toBeUndefined();
    expect(files().judge(shape([...FIVE, { name: 'Bash' }]))).toBeDefined();
    expect(files().judge(shape(FIVE.slice(1)))).toBeDefined();
    expect(files().judge(shape([]))).toBeDefined();
    expect(new ClaudeToolSurface().judge(shape(FIVE))).toBeDefined();
  });
  it('a write inside the notes root, then its result, is no stop', () => {
    const s = files();
    s.judge(shape(FIVE));
    expect(s.judge(use('t1', 'Write', { file_path: join(root, 'games', 'game-idea.md'), content: 'x' }))).toBeUndefined();
    expect(s.judge(result('t1'))).toBeUndefined();
  });
  it('a write outside, a .. path, or any other tool is a stop; a result for a call it never allowed is a stop', () => {
    const s = files();
    s.judge(shape(FIVE));
    expect(s.judge(use('t2', 'Write', { file_path: join(root, '..', '..', 'x.md') }))?.what).toBe('a file call outside its folders');
    expect(s.judge(use('t3', 'Write', { file_path: join(cwd, 'x.md') }))?.what).toBe('a file call outside its folders');
    expect(s.judge(use('t4', 'Bash', { command: 'dir' }))).toBeDefined();
    expect(s.judge(result('never'))?.what).toBe('a tool result row');
  });
  it('a result is good once: the same id twice is a stop', () => {
    const s = files();
    s.judge(shape(FIVE));
    s.judge(use('t5', 'Read', { file_path: join(shots, '2026-11-21', 'a.jpg') }));
    expect(s.judge(result('t5'))).toBeUndefined();
    expect(s.judge(result('t5'))).toBeDefined();
  });
});
