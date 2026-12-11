/** The desk says a hide that could not be kept (memory slice E), above the folded hidden list so it is seen without
 *  opening it; a kept hide says nothing. */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
const rig = vi.hoisted(() => ({ state: { visibility: null, visibilityError: null, unkept: null as string | null } }));
vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => path }));
vi.mock('../../store/chat.ts', () => ({ useChat: Object.assign((select: (s: unknown) => unknown) => select(rig.state), { getState: () => rig.state }) }));
import { HiddenList } from './HiddenList.tsx';

it('nothing is said when every hide was kept', () => {
  rig.state.unkept = null;
  expect(renderToStaticMarkup(<HiddenList />)).not.toContain('role="alert"');
});

it('a hide that could not be kept is said above the folded list, as text', () => {
  rig.state.unkept = 'That hide is in force now, but <b>Nakama</b> could not save it.';
  const html = renderToStaticMarkup(<HiddenList />);
  expect(html).toContain('That hide is in force now, but &lt;b&gt;Nakama&lt;/b&gt; could not save it.');
  expect(html.indexOf('role="alert"')).toBeLessThan(html.indexOf('<details'));
});
