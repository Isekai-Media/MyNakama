/**
 * The ONE moderation gate: the Timeout, Ban and Delete on the
 * platform actions on each chat line, and the moderation status line and its poller above the lines, are hidden from
 * the UI while it is off. Off by default. The code behind it stays whole (the daemon's moderation routes, the audit,
 * `PlatformModeration.tsx`, `ModerationStatus.tsx`); turning it on is this one value. Hiding a line from the desk and
 * the picture (`ChatModeration.tsx`) is not behind it.
 */
export const PLATFORM_MODERATION_SHOWN = false;

/** Read through a function, so a test turns the gate on by mocking this module. */
export function platformModerationShown(): boolean {
  return PLATFORM_MODERATION_SHOWN;
}
