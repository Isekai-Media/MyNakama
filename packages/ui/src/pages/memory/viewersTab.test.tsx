/** The Viewers list's strikes and moderator mark: three X
 *  marks per viewer, a moderator mark, and the chosen viewer's promote or demote that calls the role route and re-reads. */
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import { setViewerRole } from '../../api/record.ts';
import { STRIKE_MARKS, StrikeMarks, applyRole, roleChange, strikeMarks, viewerState } from './ViewersTab.tsx';

const here = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
afterEach(() => { vi.unstubAllGlobals(); });

it('three marks: all grey at zero strikes, one red per strike, never more than three', () => {
  expect(STRIKE_MARKS).toBe(3);
  expect(strikeMarks(0)).toEqual([false, false, false]);
  expect(strikeMarks(1)).toEqual([true, false, false]);
  expect(strikeMarks(2)).toEqual([true, true, false]);
  expect(strikeMarks(3)).toEqual([true, true, true]);
  expect(strikeMarks(9)).toEqual([true, true, true]);
  // A count that is not a whole number of strikes is none.
  expect(strikeMarks(-1)).toEqual([false, false, false]);
  expect(strikeMarks(Number.NaN)).toEqual([false, false, false]);
});

it('the marks draw red and grey from the theme tokens, and say the count in words', () => {
  const count = (html: string, cls: string) => html.split(cls).length - 1;
  const none = renderToStaticMarkup(<StrikeMarks count={0} />);
  expect(count(none, 'text-action')).toBe(0);
  expect(count(none, 'text-ink-muted')).toBe(3);
  expect(none).toContain('aria-label="No strikes"');
  const two = renderToStaticMarkup(<StrikeMarks count={2} />);
  expect(count(two, 'text-action')).toBe(2);
  expect(count(two, 'text-ink-muted')).toBe(1);
  expect(two).toContain('aria-label="2 strikes of 3"');
  expect(renderToStaticMarkup(<StrikeMarks count={1} />)).toContain('aria-label="1 strike of 3"');
  const many = renderToStaticMarkup(<StrikeMarks count={7} />);
  expect(count(many, 'text-action')).toBe(3);
  expect(many).toContain('aria-label="7 strikes"');
  // No colour of its own: no hex, no colour function, no palette class.
  expect(readFileSync(here('./ViewersTab.tsx'), 'utf8')).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(|(?:red|gray|grey)-\d{3}/i);
});

it('a moderator shows a moderator mark; a viewer shows none', () => {
  expect(viewerState('moderator')).toEqual({ tone: 'info', label: 'Moderator' });
  expect(viewerState('viewer')).toBeUndefined();
});

it('a viewer is promoted, a moderator demoted', () => {
  expect(roleChange('viewer')).toEqual({ to: 'moderator', label: 'Make moderator' });
  expect(roleChange('moderator')).toEqual({ to: 'viewer', label: 'Remove moderator' });
});

it('the role route is called with the next role, then the list is read again', async () => {
  const calls: string[] = [];
  const send = vi.fn(async (id: number, role: 'viewer' | 'moderator') => { calls.push(`send ${id} ${role}`); return { id, role }; });
  const reread = vi.fn(() => { calls.push('reread'); });
  expect(await applyRole({ id: 7, role: 'viewer' }, send, reread)).toBeNull();
  expect(await applyRole({ id: 7, role: 'moderator' }, send, reread)).toBeNull();
  expect(calls).toEqual(['send 7 moderator', 'reread', 'send 7 viewer', 'reread']);
});

it("a refused change says the daemon's reason and leaves the list as it was", async () => {
  const reread = vi.fn();
  const said = await applyRole({ id: 7, role: 'viewer' }, async () => { throw new Error('The memory file is read only.'); }, reread);
  expect(said).toBe('The memory file is read only.');
  expect(reread).not.toHaveBeenCalled();
});

it('setViewerRole PUTs { role } to the one role route and returns its answer', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 12, role: 'moderator' }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  expect(await setViewerRole(12, 'moderator')).toEqual({ id: 12, role: 'moderator' });
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/record/viewers/12/role');
  expect(init.method).toBe('PUT');
  expect(JSON.parse(String(init.body))).toEqual({ role: 'moderator' });
});

it("setViewerRole throws the daemon's message on a refusal", async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'no_such_viewer', message: 'No such viewer.' }), { status: 404 })));
  await expect(setViewerRole(3, 'viewer')).rejects.toThrow('No such viewer.');
});

it('the list wires it: marks and the mark on every row, the role control on the chosen one only, and no ban, timeout or hide', () => {
  const src = readFileSync(here('./ViewersTab.tsx'), 'utf8');
  expect(src).toContain('<StrikeMarks count={v.linkStrikes} />');
  expect(src).toContain('state={viewerState(v.role)}');
  expect(src).toMatch(/below=\{open\?\.id === v\.id && <div><RoleButton/);
  expect(src).toContain('applyRole(viewer, setViewerRole, reread)');
  expect(src).not.toMatch(/\b(?:ban|timeout|time out|hide)\b/i);
});
