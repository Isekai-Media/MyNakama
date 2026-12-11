/**
 * A persona's on/off toggle. One persona is on at a time (Nakama talks D): the daemon turns the others off when one
 * comes on (`personas/exclusiveOn.ts`). Refresh after either outcome: failed starts restore others, and a failed stop
 * must retain its actual state. The daemon awaits main and role exits before acknowledging Off.
 */
export async function setEnabled(
  id: string,
  enabled: boolean,
  deps: { update: (id: string, patch: { enabled: boolean }) => Promise<unknown>; refresh: () => Promise<void> },
): Promise<void> {
  try {
    await deps.update(id, { enabled });
  } finally {
    await deps.refresh();
  }
}
