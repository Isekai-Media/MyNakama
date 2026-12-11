import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ChatWindowHeader, ChatWindowLayout, CHAT_WINDOW_HEADER_SLOTS } from './ChatWindowHeader.tsx';
import { ChatWindowSectionView } from './ChatWindowSection.tsx';
import { DEFAULT_CHAT_WINDOW } from '@nakama/contracts/settings';

const shell = vi.hoisted(() => ({ widget: false }));
vi.mock('../../lib/chatWidget.ts', () => ({ isChatWidget: () => shell.widget, closeChatWidget: vi.fn() }));
beforeEach(() => { shell.widget = false; });
const render = () => renderToStaticMarkup(<MemoryRouter><ChatWindowHeader /></MemoryRouter>);
it('leaves the browser header free of shell controls', () => {
  expect(render()).not.toContain('data-tauri-drag-region');
  expect(render()).not.toContain('Close Nakama Chat');
});
it('registers drag and close after the gear, active only in the widget', () => {
  expect(CHAT_WINDOW_HEADER_SLOTS.map(slot => slot.id)).toEqual(['gear', 'drag', 'close']);
  shell.widget = true;
  expect(render()).toContain('data-tauri-drag-region');
  expect(render()).toContain('Close Nakama Chat');
});
it('leaves page chrome to the route layout, not a section partway down settings', () => {
  shell.widget = true;
  const html = renderToStaticMarkup(<MemoryRouter><ChatWindowSectionView
    draft={DEFAULT_CHAT_WINDOW} url="http://localhost/overlay/chat/desk" saving={false} status="" error=""
    onEdit={() => {}} onSave={() => {}} onCopy={() => {}} /></MemoryRouter>);
  expect(html).not.toContain('chat-window-header');
  expect(html).toContain('Back to Nakama Chat');
});

const routedView = () => renderToStaticMarkup(<MemoryRouter initialEntries={['/settings']}><Routes>
  <Route element={<ChatWindowLayout />}><Route path="settings" element={<main><h1>Settings title</h1></main>} /></Route>
</Routes></MemoryRouter>);

it('puts the widget header before the whole routed view in its own scroll area', () => {
  shell.widget = true;
  const html = routedView();
  expect(html.match(/<header/g)).toHaveLength(1);
  expect(html).toContain('Close Nakama Chat');
  expect(html).toContain('</header><div class="chat-window-content"><main><h1>Settings title');
});

it('adds no widget chrome or wrapper to the settings route outside the widget', () => {
  expect(routedView()).toBe('<main><h1>Settings title</h1></main>');
});
