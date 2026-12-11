import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { useHealthPoll } from '../hooks/useHealthPoll.ts';
import { useDaemonWs } from '../hooks/useDaemonWs.ts';
import { OnboardingGate } from '../onboarding/OnboardingGate.tsx';
import { StreamerSetupGate } from '../onboarding/streamer/StreamerSetupGate.tsx';
import { useProfile } from '../store/profile.ts';
import { AppNav } from '../shell/AppNav.tsx';
import { StudioHost } from '../pages/companions/StudioHost.tsx';
import { VoicePlayer } from '../voice/VoicePlayer.tsx';
import { TalkHost } from '../voice/TalkHost.tsx';
import { FolderConfirmPopup } from '../pages/notebook/FolderConfirmPopup.tsx';
import { BrainQuestionNotice } from './BrainQuestionNotice.tsx';
import { UpdateNotice } from './UpdateNotice.tsx';

/**
 * One scroll owner per region (2026-11-20: the Overview scrolled twice). The frame is exactly the window and
 * never overflows it; the nav scrolls inside itself on a short wide window; the section scrolls inside `main`.
 * `main` is `relative` so it is the containing block of every absolute descendant: without it a section's
 * `sr-only` text (the kit Slider's label, low in the Overview's Quick settings) is placed against the document,
 * at its spot deep in the scrolled content, and stretches the document into a second, dark scroll.
 */
export const FRAME_CLASS = 'h-full flex flex-col lg:flex-row overflow-hidden';
export const NAV_SCROLL_CLASS = 'shrink-0 lg:h-full lg:overflow-y-auto overscroll-contain';
export const SECTION_SCROLL_CLASS = 'relative flex-1 min-w-0 min-h-0 overflow-auto overscroll-contain';

/**
 * The app's frame: the kit's nav (shell/AppNav.tsx: a side rail on a wide window, a top row on a narrow one) and the
 * section beside it. It holds the app's standing feeds (the health poll, the daemon socket, the profile) and nothing
 * a screen draws: a screen is one shell/AppPage.tsx inside the outlet.
 */
export function Layout() {
  useHealthPoll();
  useDaemonWs();
  useEffect(() => {
    const controller = new AbortController();
    void useProfile.getState().load(controller.signal);
    return () => controller.abort();
  }, []);

  // The first run fills the whole window (no nav); the CLI step now lives inside it, after the hatch.
  return (
    <OnboardingGate>
    <StreamerSetupGate>
    <div className={FRAME_CLASS}>
      <div className={NAV_SCROLL_CLASS}><AppNav /></div>
      <main className={SECTION_SCROLL_CLASS}>
        <Outlet />
        {/* Beside the outlet, not in it: the studio outlives a section change (StudioHost). */}
        <StudioHost />
        <VoicePlayer />
        <TalkHost />
        {/* Round 2: a folder rename or delete waiting for its second confirmation pops up wherever the user is. */}
        <FolderConfirmPopup />
        {/* A Brain's start-up question, wherever the user is: its words and the way to the CLI to answer it. */}
        <BrainQuestionNotice />
        {/* A newer Nakama: its version and notes, and the one click that installs it and restarts. */}
        <UpdateNotice />
      </main>
    </div>
    </StreamerSetupGate>
    </OnboardingGate>
  );
}
