import { lazy, Suspense, useEffect } from 'react';
import { openChatWidgetAtStart } from './lib/chatWidget.ts';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { EmptyState } from '@nakama/kit';
import { Layout } from './components/Layout.tsx';
import { AppPage } from './shell/AppPage.tsx';
import { Overview } from './pages/Overview.tsx';
import { Personas } from './pages/Personas.tsx';
import { PersonaEditor } from './pages/PersonaEditor.tsx';
import { PersonaCli } from './pages/PersonaCli.tsx';
import { MemoryPage } from './pages/memory/MemoryPage.tsx';
import { MEMORY_ROUTE } from './pages/memory/label.ts';
import { SettingsLayout } from './pages/settings/SettingsLayout.tsx';
import { FirstScreen } from './pages/settings/FirstScreen.tsx';
import { OldSettingsAddress } from './pages/settings/OldSettingsAddress.tsx';
import { DesktopTab } from './pages/settings/DesktopTab.tsx';
import { lazyBehind, lazyPage } from './shell/Needs.tsx';
import { BrainSettingsLink } from './shell/BrainSettingsLink.tsx';
import { STREAMER_HUB } from './lib/profile.ts';

// Code-split the stage pages so three.js (~1.5 MB) only loads where needed (the Companion Studio's own split is in
// pages/companions/StudioHost.tsx).
const StagePreviewWindow = lazy(() =>
  import('./pages/companions/StagePreviewWindow.tsx').then((m) => ({ default: m.StagePreviewWindow })),
);
const DesktopPresenter = lazy(() =>
  import('./pages/DesktopPresenter.tsx').then((m) => ({ default: m.DesktopPresenterRoute })),
);
/** The talk box above the desktop companion (its own window, `nakama-talk`): outside the Layout, like the presenter. */
const TalkBox = lazy(() => import('./pages/talkBox/TalkBoxPage.tsx'));
const AvatarOverlay = lazy(() =>
  import('./pages/AvatarOverlay.tsx').then((m) => ({ default: m.AvatarOverlay })),
);

// The streamer entry points, each code-split behind its need (desktop mode C2): the main window fetches a streamer page
// only once the daemon says its module belongs, so a desktop window never loads one. The hub needs any streamer module.
const Streamer = lazyBehind(STREAMER_HUB, () => import('./pages/streamer/Streamer.tsx').then((m) => ({ default: m.Streamer })));
const StreamerTab = lazyBehind(STREAMER_HUB, () => import('./pages/settings/StreamerTab.tsx').then((m) => ({ default: m.StreamerTab })));
// The chat windows open outside the Layout (OBS, the desk window, a browser), where the profile is never read: split,
// not guarded.
const ChatOverlay = lazyPage(() => import('./pages/ChatOverlay.tsx').then((m) => ({ default: m.ChatOverlay })));
const ChatOverlaySettings = lazyPage(() => import('./pages/ChatOverlaySettings.tsx').then((m) => ({ default: m.ChatOverlaySettings })));
const ChatWindowPage = lazyPage(() => import('./pages/chatWindow/ChatWindowPage.tsx').then((m) => ({ default: m.ChatWindowPage })));
const ChatWindowLayout = lazyPage(() => import('./pages/chatWindow/ChatWindowHeader.tsx').then((m) => ({ default: m.ChatWindowLayout })));

export function App() {
  useEffect(() => { void openChatWidgetAtStart().catch(error => console.warn('Nakama Chat could not open at start', error)); }, []);
  return (
    <BrowserRouter>
      <BrainSettingsLink />
      <Routes>
        <Route element={<ChatWindowLayout />}>
          <Route path="overlay/chat/settings" element={<ChatOverlaySettings />} />
        </Route>
        {/* The desk window (Nakama Chat): opaque, with a header and the companion's strip; never on the picture. */}
        <Route path="overlay/chat/desk" element={<ChatWindowPage />} />
        <Route path="overlay/chat" element={<ChatOverlay />} />
        {/* OBS overlay — chrome-less + transparent, OUTSIDE the app Layout. */}
        <Route
          path="overlay/avatar"
          element={
            <Suspense fallback={null}>
              <AvatarOverlay />
            </Suspense>
          }
        />
        {/* The Companion Studio's popped-out OBS preview (its own window), OUTSIDE the app Layout. */}
        <Route
          path="companions/preview"
          element={
            <Suspense fallback={null}>
              <StagePreviewWindow />
            </Suspense>
          }
        />
        {/* The talk box window (Tauri): transparent, OUTSIDE the app Layout. */}
        <Route
          path="presenter/talk"
          element={
            <Suspense fallback={null}>
              <TalkBox />
            </Suspense>
          }
        />
        {/* The desktop presenter window (Tauri): transparent, OUTSIDE the app Layout. */}
        <Route
          path="presenter/desktop"
          element={
            <Suspense fallback={null}>
              <DesktopPresenter />
            </Suspense>
          }
        />
        <Route element={<Layout />}>
          <Route index element={<Overview />} />
          <Route path="personas" element={<Personas />} />
          <Route path="personas/:id" element={<PersonaEditor />} />
          <Route path="personas/:id/cli" element={<PersonaCli />} />
          <Route path="streamer" element={<Streamer />} />
          <Route path={MEMORY_ROUTE} element={<MemoryPage />} />
          <Route path="chat" element={<Navigate to="/streamer" replace />} />
          {/* The Companion Studio is persistent (Nakama talks A): Layout's StudioHost mounts it on the first visit and keeps it
              for the session, so this route only claims the address; leaving it hides the studio, never unmounts it. */}
          <Route path="companions" element={null} />
          {/* The old Avatar Studio address (bookmarks, Settings' old link) lands on the Companion Studio. */}
          <Route path="avatar" element={<Navigate to="/companions" replace />} />
          {/* Settings in layers: General (its main topics open in place), the Desktop tab and the Streamer tab
              (pages/settings/tabs.ts lists the tabs). The old More addresses land on the topic that holds them (H2). */}
          <Route path="settings" element={<SettingsLayout />}>
            <Route index element={<FirstScreen />} />
            <Route path="more" element={<OldSettingsAddress />} />
            <Route path="more/:panelId" element={<OldSettingsAddress />} />
            <Route path="streamer" element={<StreamerTab />} />
            <Route path="desktop" element={<DesktopTab />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

function NotFound() {
  return (
    <AppPage title="Not found">
      <EmptyState icon="alert" title="Nothing lives at this address" body="No screen matches this URL. Pick one from the menu." />
    </AppPage>
  );
}
