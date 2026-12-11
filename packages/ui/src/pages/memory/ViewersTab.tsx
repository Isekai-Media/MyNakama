import { useEffect, useState } from 'react';
import { Btn, Card, Collapsible, EmptyState, Icon, ListRow, SearchField, Segmented, type Tone } from '@nakama/kit';
import { PLATFORM_NAMES, VIEWER_PLATFORMS, type ViewerPlatform } from '@nakama/contracts/chatRecord';
import { VIEWERS_PAGE, getRecordViewers, getViewerLines, setViewerRole, type RecordLine, type RecordPage, type RecordViewer, type ViewerRole, type ViewerRoleAnswer } from '../../api/record.ts';
import { viewerDetail } from '../../adapters/memoryTimeline.ts';
import { LinesCard } from './LinesCard.tsx';
import { READ_FAILED } from './memoryView.ts';
import { usePaged } from './usePaged.ts';

/** What the list's fold says beside its title: how many are on the page, and that there are more to load. */
export const shownLine = (shown: number, more: boolean): string => `${shown} shown${more ? ', more to load' : ''}`;

/** How many X marks each viewer shows (2026-12-05: "three X's greyed out and they have zero, and then it shows up
 *  red as one, and then two … or three if they have three"). */
export const STRIKE_MARKS = 3;
/** Which of the three marks are red: one per kept link strike, from the left, never more than three. */
export function strikeMarks(count: number): boolean[] {
  const red = Number.isFinite(count) ? Math.min(STRIKE_MARKS, Math.max(0, Math.floor(count))) : 0;
  return Array.from({ length: STRIKE_MARKS }, (_, i) => i < red);
}
/** The marks in words, for a screen reader and the tooltip: the real count, even past three. */
function strikeWords(count: number): string {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (n === 0) return 'No strikes';
  return n > STRIKE_MARKS ? `${n} strikes` : `${n} ${n === 1 ? 'strike' : 'strikes'} of ${STRIKE_MARKS}`;
}
/** A viewer's kept link strikes as three X marks: red (the theme's action ink) per strike, the rest muted. */
export function StrikeMarks({ count }: { count: number }) {
  const words = strikeWords(count);
  return (
    <span role="img" aria-label={words} title={words} className="flex items-center gap-1">
      {/* The ink sits on the mark's span: the kit's Icon takes its size from `size`, and a className would replace it. */}
      {strikeMarks(count).map((red, i) => <span key={i} className={red ? 'text-action' : 'text-ink-muted'}><Icon name="x" size="sm" /></span>)}
    </span>
  );
}

/** The moderator mark on a viewer's row (ruling 2: set by the streamer's hand only); a viewer has none. */
export const viewerState = (role: ViewerRole): { tone: Tone; label: string } | undefined =>
  role === 'moderator' ? { tone: 'info', label: 'Moderator' } : undefined;

/** The chosen viewer's one role control: a viewer is promoted, a moderator demoted. */
export const roleChange = (role: ViewerRole): { to: ViewerRole; label: string } =>
  role === 'moderator' ? { to: 'viewer', label: 'Remove moderator' } : { to: 'moderator', label: 'Make moderator' };

/** Send the change through the role route, then read the list again so it shows the role the file holds. A refusal
 *  reads nothing and returns the daemon's plain reason; null means it was changed. */
export async function applyRole(
  viewer: Pick<RecordViewer, 'id' | 'role'>,
  send: (id: number, role: ViewerRole) => Promise<ViewerRoleAnswer>,
  reread: () => void,
): Promise<string | null> {
  try {
    await send(viewer.id, roleChange(viewer.role).to);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  reread();
  return null;
}

/** The chosen viewer's promote or demote, busy while the daemon answers. */
function RoleButton({ viewer, onChange }: { viewer: RecordViewer; onChange: (viewer: RecordViewer) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const change = roleChange(viewer.role);
  return (
    <Btn variant="secondary" loading={busy} onClick={() => { setBusy(true); void onChange(viewer).finally(() => setBusy(false)); }}>
      {change.label}
    </Btn>
  );
}

/** Each platform as a person reads it; a viewer from no known platform is Other. */
export const PLATFORM_LABEL: Readonly<Record<ViewerPlatform, string>> = { twitch: PLATFORM_NAMES.twitch!, youtube: PLATFORM_NAMES.youtube!, kick: PLATFORM_NAMES.kick!, unknown: 'Other' };
const platformLabel = (p: string): string => PLATFORM_LABEL[p as ViewerPlatform] ?? p;

/** The platforms that have a saved viewer, in the fixed order (`VIEWER_PLATFORMS`): one small read of each. */
export async function platformsWithViewers(read: (platform: ViewerPlatform) => Promise<RecordPage<RecordViewer>>): Promise<ViewerPlatform[]> {
  const held = await Promise.all(VIEWER_PLATFORMS.map(async (p) => ((await read(p)).rows.length > 0 ? p : null)));
  return held.filter((p): p is ViewerPlatform => p !== null);
}

/** The platforms with viewers, read when the tab opens and again when a fresh line comes from a platform not held. */
function usePlatforms(fresh: readonly RecordLine[]): ViewerPlatform[] | null {
  const [platforms, setPlatforms] = useState<ViewerPlatform[] | null>(null);
  const missing = platforms !== null && fresh.some((r) => r.viewer !== null && !platforms.includes((r.platform ?? 'unknown') as ViewerPlatform));
  useEffect(() => {
    if (platforms !== null && !missing) return undefined;
    const c = new AbortController();
    platformsWithViewers((platform) => getRecordViewers({ platform, limit: 1 }, c.signal)).then((p) => { if (!c.signal.aborted) setPlatforms(p); }, () => { if (!c.signal.aborted) setPlatforms((held) => held ?? []); });
    return () => c.abort();
  }, [platforms, missing]);
  return platforms;
}

/**
 * Viewers (platforms first, so one name never shows twice in a list): the platforms that have viewers,
 * then the chosen platform's viewers (most recently seen first) and the chosen viewer's lines across sessions. The list
 * is read fifty at a time (2026-11-23: "we don't wanna load all users every single time so just batch it"), with
 * More viewers for the next fifty, and it folds inside its card. Finding a viewer by name asks the whole store on that
 * platform, never only the fifty on the page. The tab shows only once streamer is set up (`MemoryPage` `memoryTabs`).
 */
export function ViewersTab({ fresh, detail }: { fresh: readonly RecordLine[]; detail: boolean }) {
  const platforms = usePlatforms(fresh);
  const [chosen, setChosen] = useState<ViewerPlatform | null>(null);
  const picked: ViewerPlatform | null = chosen && platforms?.includes(chosen) ? chosen : (platforms?.[0] ?? null);
  const [name, setName] = useState('');
  const list = usePaged<RecordViewer>(
    (last, signal) => (picked ? getRecordViewers({ platform: picked, before: last?.id, q: name, limit: VIEWERS_PAGE }, signal) : Promise.resolve({ rows: [], more: false })),
    `viewers:${picked ?? ''}:${name}`,
  );
  const [open, setOpen] = useState<RecordViewer | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const reread = list.reload;
  const onRole = async (viewer: RecordViewer) => setRefused(await applyRole(viewer, setViewerRole, reread));
  const where = picked ? PLATFORM_LABEL[picked] : null;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 items-start gap-gutter">
        <Card
          id="memory.viewers"
          icon="users"
          title="Viewers"
          subtitle="Pick a platform to see everyone who messaged there, most recently seen first."
          loading={platforms === null || (picked !== null && !list.loaded)}
        >
          {platforms !== null && platforms.length > 0 && (
            <Segmented label="Platform" choices={platforms.map((p) => ({ id: p, label: PLATFORM_LABEL[p] }))} value={picked ?? platforms[0]!} isDefault={false}
              onPick={(p) => { setChosen(p); setOpen(null); setRefused(null); }} />
          )}
          {where && <SearchField label={`Find a viewer by name, among everyone saved on ${where}`} value={name} onChange={setName} />}
          {list.failed && list.rows.length > 0 && <p role="alert" className="text-caption text-action">{READ_FAILED}</p>}
          {refused && <p role="alert" className="text-caption text-action">{refused}</p>}
          {platforms !== null && list.rows.length === 0 && (list.failed
            ? <EmptyState icon="clock" title="Waiting for the memory file" body="Viewers show here once Nakama can read the file again." />
            : <EmptyState icon="users" title="No viewers" body={where && name.trim() ? `No one by that name on ${where}.` : 'A viewer is saved here from their first chat line.'} />)}
          {where && list.rows.length > 0 && (
            <Collapsible id="memory.viewers.list" title={name.trim() ? `Found on ${where}` : where} aside={shownLine(list.rows.length, list.more)}>
              {list.rows.map((v) => (
                <ListRow key={v.id} icon="users" title={v.displayName} detail={viewerDetail(v)} state={viewerState(v.role)}
                  // The chosen viewer's role control sits under its row, so a narrow window keeps the row in its card.
                  below={open?.id === v.id && <div><RoleButton viewer={v} onChange={onRole} /></div>}
                  action={<>
                    <StrikeMarks count={v.linkStrikes} />
                    <Btn variant={open?.id === v.id ? 'primary' : 'secondary'} aria-pressed={open?.id === v.id} onClick={() => { setRefused(null); setOpen(v); }}>{open?.id === v.id ? 'Reading' : 'Read'}</Btn>
                  </>} />
              ))}
              {/* The next page sits at the list's end and folds away with it. */}
              {list.more && <div><Btn variant="secondary" onClick={list.next}>More viewers</Btn></div>}
            </Collapsible>
          )}
        </Card>
      {open ? (
        <LinesCard
          id="memory.viewer-lines"
          icon="chat"
          className="lg:col-span-2"
          title={`${open.displayName} · ${platformLabel(open.platform)}`}
          subtitle="Their lines across sessions, newest first."
          listKey={`v${open.id}:${detail}`}
          fresh={fresh}
          newestFirst
          belongs={(r) => r.viewer === open.id}
          read={(last, signal) => getViewerLines(open.id, { before: last?.id, detail }, signal)}
        />
      ) : (
        <Card id="memory.viewer-lines" icon="chat" title="Timeline" subtitle="One viewer's lines across every session." className="lg:col-span-2">
          <EmptyState icon="users" title="Choose a viewer" body="Pick a viewer to read everything they said." />
        </Card>
      )}
    </div>
  );
}
