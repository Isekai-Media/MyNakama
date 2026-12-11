import { useState, type ReactNode } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { Icon, IconBtn } from '@nakama/kit';
import { CHAT_WINDOW_SETTINGS_TARGET, CHAT_WINDOW_TITLE } from './route.ts';
import { closeChatWidget, isChatWidget } from '../../lib/chatWidget.ts';
import './chatWindow.css';

interface HeaderSlot {
  id: string;
  render: () => ReactNode;
  widgetOnly?: boolean;
}

/** Secondary widget views scroll below the shell; browser and main-window routes keep their own layout. */
export function ChatWindowLayout() {
  if (!isChatWidget()) return <Outlet />;
  return <div className="chat-window">
    <ChatWindowHeader />
    <div className="chat-window-content"><Outlet /></div>
  </div>;
}

function CloseSlot() {
  const [error, setError] = useState('');
  return <>
    <IconBtn icon="x" label="Close Nakama Chat"
      onClick={() => { void closeChatWidget().catch(() => setError('Could not close Nakama Chat.')); }} />
    {error && <span role="alert">{error}</span>}
  </>;
}

function GearSlot() {
  return <Link to={CHAT_WINDOW_SETTINGS_TARGET} className="chat-window-gear" aria-label="Chat window settings" title="Chat window settings">
    <Icon name="settings" />
  </Link>;
}

/** The header's controls, left to right after the name. A later control is one line here. */
export const CHAT_WINDOW_HEADER_SLOTS: readonly HeaderSlot[] = [
  { id: 'gear', render: () => <GearSlot /> },
  { id: 'drag', widgetOnly: true, render: () => <span data-tauri-drag-region className="chat-window-drag" aria-label="Move Nakama Chat" /> },
  { id: 'close', widgetOnly: true, render: () => <CloseSlot /> },
];

export function ChatWindowHeader({ slots = CHAT_WINDOW_HEADER_SLOTS }: { slots?: readonly HeaderSlot[] }) {
  const widget = isChatWidget();
  return <header className="chat-window-header">
    <span className="chat-window-name" data-tauri-drag-region={widget || undefined}>{CHAT_WINDOW_TITLE}</span>
    <div className="chat-window-slots">
      {slots.filter(slot => !slot.widgetOnly || widget).map(slot => <span key={slot.id} data-slot={slot.id}>{slot.render()}</span>)}
    </div>
  </header>;
}
