import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => `http://127.0.0.1:3747${path}` }));
import { PERSONALITY_HEADING, savePersonality, withPersonalitySection } from './claudemd.ts';

const USER_BLOCK = '<!-- nakama:user (written by Nakama from Settings; edits inside are replaced) -->\nThe user is Sam.\n<!-- /nakama:user -->\n';

afterEach(() => vi.unstubAllGlobals());

it('a new persona with no notes gets the personality as its own section', () => {
  expect(withPersonalitySection('', 'Dry and witty.')).toBe(`${PERSONALITY_HEADING}\nDry and witty.\n`);
});

it('notes already there (the user block Nakama writes) are kept byte for byte, the personality after them', () => {
  const next = withPersonalitySection(USER_BLOCK, 'Dry and witty.');
  expect(next.startsWith(USER_BLOCK)).toBe(true);
  expect(next).toBe(`${USER_BLOCK}\n${PERSONALITY_HEADING}\nDry and witty.\n`);
});

it('savePersonality reads the notes, then writes them back with the section added', async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (!init?.method) return new Response(JSON.stringify({ path: 'p', content: USER_BLOCK, exists: true }));
    return new Response(JSON.stringify({ ok: true, path: 'p' }));
  });
  vi.stubGlobal('fetch', fetchMock);
  await savePersonality('sable', 'Dry and witty.');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const [url, init] = fetchMock.mock.calls[1]!;
  expect(url).toContain('/api/personas/sable/claudemd');
  expect(init?.method).toBe('PUT');
  expect(JSON.parse(String(init?.body)).content).toBe(withPersonalitySection(USER_BLOCK, 'Dry and witty.'));
});

it('a read that fails writes nothing', async () => {
  const fetchMock = vi.fn(async () => new Response('', { status: 404 }));
  vi.stubGlobal('fetch', fetchMock);
  await expect(savePersonality('sable', 'Dry and witty.')).rejects.toThrow('claudemd 404');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
