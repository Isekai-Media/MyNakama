/**
 * One message on the /avatar control channel (useAvatarStage's socket): the renderer runs the command; a
 * `companionPrefs` command is then handed to the page too, so the page can resolve what it owns and call the renderer's
 * setters (the frame cap: the app's URL > prefs > 30 precedence, contract C1). The engine owns
 * no such vocabulary. Text that is not a command, or a handler that throws, never breaks the channel.
 *
 * One dragon source (frozen contracts 3 and 4): `{ cmd: 'studio', op }` and
 * `{ cmd: 'studioWatch', on }` are the PAGE's (the studio's op to map, and whether a studio watches), never the
 * renderer's: they go to `studio`'s handlers only, and a page without them drops them quietly. The op is handed over as
 * it came (channel data: the page's mapping reads it field by field).
 *
 * The move request's contract 2: `{ cmd: 'move', action | place }` is the brain's move request. It goes to the
 * renderer's move lane only, as it came (the lane parses it field by field and refuses any other shape), never to the
 * command switch; a renderer without a lane drops it.
 */
import type { AvatarCommand } from '../api/avatar.ts';

export type CompanionPrefsCommand = Extract<AvatarCommand, { cmd: 'companionPrefs' }>;

/**
 * The page's subscribers to the `companionPrefs` command (`useAvatarStage().onCompanionPrefs`). The command arrives on
 * a reconnect's greeting, a prefs change, a profile change and a companion switch; it does not name the species, so a
 * page that follows a switch reads the species again (the OBS live swap card's Part A contract). A subscriber that
 * throws is the page's: it breaks neither the channel nor the others.
 */
export class CompanionPrefsFeed {
  private readonly subs = new Set<(cmd: CompanionPrefsCommand) => void>();
  on(cb: (cmd: CompanionPrefsCommand) => void): () => void { this.subs.add(cb); return () => { this.subs.delete(cb); }; }
  emit(cmd: CompanionPrefsCommand): void {
    for (const cb of [...this.subs]) { try { cb(cmd); } catch { /* the page's */ } }
  }
}

/** The page's studio handlers (the OBS source's page; none elsewhere). */
interface StudioHandlers {
  onStudioOp?: (op: unknown) => void;
  onStudioWatch?: (on: boolean) => void;
}

export function deliverCommand(
  data: unknown,
  renderer: { handleCommand(cmd: AvatarCommand): void; move?(raw: unknown): void },
  onCompanionPrefs?: (cmd: CompanionPrefsCommand) => void,
  studio?: StudioHandlers,
): void {
  let cmd: AvatarCommand;
  try { cmd = JSON.parse(typeof data === 'string' ? data : '') as AvatarCommand; } catch { return; }
  const page = cmd as { cmd?: unknown; op?: unknown; on?: unknown } | null;
  if (page?.cmd === 'studio') { try { studio?.onStudioOp?.(page.op); } catch { /* the page's */ } return; }
  if (page?.cmd === 'move') { try { renderer.move?.(cmd); } catch { /* the lane logs its own answers */ } return; }
  if (page?.cmd === 'studioWatch') { if (typeof page.on === 'boolean') try { studio?.onStudioWatch?.(page.on); } catch { /* the page's */ } return; }
  try { renderer.handleCommand(cmd); } catch { /* the renderer logs its own failures */ }
  if (cmd?.cmd === 'companionPrefs' && onCompanionPrefs) {
    try { onCompanionPrefs(cmd); } catch { /* the page's handler is the page's */ }
  }
}
