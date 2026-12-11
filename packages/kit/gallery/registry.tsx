import { useState, type ReactNode } from 'react';
import {
  ActionBanner, BookPage, BroadcastBar, Btn, Card, ChatLine, Collapsible, CompanionArt, CompanionPresence, ConnectionTile, EmptyState, EventRow,
  FilterChips, Icon, ICON_NAMES, IconBtn, ListRow, NavRail, NoEntryMark, NotificationBell, NotificationDrawer, Page, PageHeader, PersonaCard, PowerControl,
  ProBadge, ReadinessChecklist, FactList, RouteTag, CHAT_ROUTES, Segmented, Slider, StatusDot, StatusPill, StepProgress, Toggle, TONES,
  spoolUpSteps, SeatSpoolUp, seatSteps, personaFlow, COMPANION_IDS,
} from '../src/index.ts';
import { CHAT, EVENTS, HELPERS, LINKS, NAV, NOTICES, PERSONAS, PLATFORM_CHIPS, READINESS, T0, seatsAt } from './sample.ts';
import { TypeScalePage, TokensPage } from './pages.tsx';
import { OverviewMock } from './mocks/Overview.tsx';
import { PersonasMock } from './mocks/Personas.tsx';
import { StreamerMock } from './mocks/Streamer.tsx';

/** The slider's onCommit: the value follows the thumb, and "Saved" changes only when the person lets go. */
function CommitSlider() {
  const [value, setValue] = useState(100);
  const [saved, setSaved] = useState(100);
  return (
    <span className="flex flex-col gap-1">
      <Slider label="Size" value={value} min={50} max={200} step={5} onChange={setValue} onCommit={setSaved} format={(v) => `${v}%`} icon="expand" />
      <span className="text-caption text-ink-muted">Saved: {saved}%</span>
    </span>
  );
}

/** A book page's Copy: the line pressed says Copied (the gallery writes nothing to the clipboard). */
function CopyBookPage() {
  const [copied, setCopied] = useState<string | null>(null);
  const text = ['It walks when it is calm and runs when it is lively.', '• `walk`: a stroll', '• `run`: a gallop'];
  return (
    <>
      <State name="with command lines (press Copy)"><span className="w-[28rem]"><BookPage title="Walk and run" text={text} commands={['SKILL move walk', 'SKILL move run']} onCopy={setCopied} copied={copied} /></span></State>
      <State name="no command lines (an alert, a rule)"><span className="w-[28rem]"><BookPage title="Alerts" text={['A follow, a sub or a raid plays its reaction by itself.']} /></span></State>
    </>
  );
}

/** One gallery page. `kit` names the kit export it shows (the purity test checks every component has a page). */
export interface Entry {
  id: string;
  group: string;
  title: string;
  kit?: string[];
  /** A mock screen renders full width, without the gallery's own column. */
  mock?: boolean;
  render: () => ReactNode;
}

/** One named state of a component on its page. */
export function State({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section data-state-demo={name} className="flex flex-col gap-2">
      <h3 className="text-eyebrow uppercase tracking-wider text-ink-muted">{name}</h3>
      <div className="flex flex-wrap items-start gap-3">{children}</div>
    </section>
  );
}

const noop = () => {};
const p0 = PERSONAS[0]!;

export const ENTRIES: Entry[] = [
  { id: 'type-scale', group: 'Foundations', title: 'Type scale', render: () => <TypeScalePage /> },
  { id: 'tokens', group: 'Foundations', title: 'Tokens', render: () => <TokensPage /> },
  {
    id: 'icons', group: 'Foundations', title: 'Icons', kit: ['Icon'],
    render: () => (
      <State name="all icons, md">
        {ICON_NAMES.map((n) => (
          <span key={n} className="flex flex-col items-center gap-1 w-20 text-ink"><Icon name={n} size="lg" /><span className="text-caption text-ink-muted">{n}</span></span>
        ))}
      </State>
    ),
  },

  {
    id: 'buttons', group: 'Actions', title: 'Buttons', kit: ['Btn'],
    render: () => (
      <>
        <State name="idle">
          <Btn variant="primary" size="md">Primary</Btn>
          <Btn variant="secondary" size="md">Secondary</Btn>
          <Btn variant="quiet" size="md">Quiet</Btn>
          <Btn variant="danger" size="md">Danger</Btn>
          <Btn variant="primary" icon={<Icon name="play" />}>With icon</Btn>
        </State>
        <State name="loading"><Btn variant="primary" size="md" loading>Saving</Btn><Btn variant="secondary" size="md" loading>Checking</Btn></State>
        <State name="disabled"><Btn variant="primary" size="md" disabled>Primary</Btn><Btn variant="secondary" size="md" disabled>Secondary</Btn></State>
      </>
    ),
  },
  {
    id: 'icon-buttons', group: 'Actions', title: 'Icon buttons', kit: ['IconBtn'],
    render: () => (
      <>
        <State name="idle"><IconBtn icon="bell" label="Notifications" /><IconBtn icon="terminal" label="Open CLI" variant="secondary" /><IconBtn icon="play" label="Start" variant="primary" /></State>
        <State name="warning (a count)"><IconBtn icon="bell" label="Notifications" variant="secondary" badge={2} /><IconBtn icon="bell" label="Notifications" variant="secondary" badge={14} /></State>
        <State name="disabled"><IconBtn icon="play" label="Start" variant="primary" disabled /></State>
      </>
    ),
  },
  {
    id: 'power', group: 'Actions', title: 'Power control', kit: ['PowerControl'],
    render: () => (
      <>
        <State name="idle (stopped)"><PowerControl state="stopped" subject="Tovar" /></State>
        <State name="loading (spawning)"><PowerControl state="spawning" subject="Tovar" /></State>
        <State name="active (running)"><PowerControl state="running" subject="Tovar" /></State>
        <State name="error"><PowerControl state="error" subject="Tovar" /></State>
      </>
    ),
  },

  {
    id: 'status', group: 'Status', title: 'Status pill and dot', kit: ['StatusPill', 'StatusDot'],
    render: () => (
      <>
        <State name="pill, every tone">{TONES.map((t) => <StatusPill key={t} tone={t} label={t} />)}</State>
        <State name="dot, every tone">{TONES.map((t) => <span key={t} className="flex items-center gap-1.5 text-caption text-ink-muted"><StatusDot state={t} />{t}</span>)}</State>
        <State name="dot, the daemon link">{(['connected', 'connecting', 'disconnected'] as const).map((s) => <span key={s} className="flex items-center gap-1.5 text-caption text-ink-muted"><StatusDot state={s} />{s}</span>)}</State>
      </>
    ),
  },
  {
    id: 'connection-tile', group: 'Status', title: 'Connection tile', kit: ['ConnectionTile'],
    render: () => (
      <>
        <State name="active (connected)"><span className="w-80"><ConnectionTile {...LINKS[0]!} /></span></State>
        <State name="loading (connecting, reconnecting)">
          <span className="w-80"><ConnectionTile icon="monitor" name="App" detail="Nakama daemon" state="connecting" /></span>
          <span className="w-80"><ConnectionTile icon="link" name="Streamer.bot" detail="Stream integration" state="reconnecting" /></span>
        </State>
        <State name="error (disconnected)"><span className="w-80"><ConnectionTile {...LINKS[1]!} /></span></State>
        <State name="idle (unknown)"><span className="w-80"><ConnectionTile {...LINKS[2]!} /></span></State>
      </>
    ),
  },
  {
    id: 'facts', group: 'Status', title: 'Fact list', kit: ['FactList'],
    render: () => (
      <>
        <State name="active (known facts)"><span className="w-96"><FactList items={[{ id: 'v', label: 'Version', value: '0.1.0 (sample)' }, { id: 'c', label: 'Commit', value: 'abc123 (sample)' }, { id: 's', label: 'Chosen species', value: 'dragon (sample)' }]} /></span></State>
        <State name="unknown (the read failed)"><span className="w-96"><FactList items={[{ id: 'v', label: 'Version', value: 'unknown' }, { id: 'c', label: 'Commit', value: 'unknown' }]} /></span></State>
      </>
    ),
  },
  {
    id: 'readiness', group: 'Status', title: 'Readiness checklist', kit: ['ReadinessChecklist'],
    render: () => (
      <>
        <State name="active (ready)"><span className="w-96"><ReadinessChecklist items={READINESS.map((i) => ({ ...i, state: 'ok' as const }))} /></span></State>
        <State name="warning"><span className="w-96"><ReadinessChecklist items={READINESS.filter((i) => i.state !== 'blocked')} /></span></State>
        <State name="error (a blocked dependency)"><span className="w-96"><ReadinessChecklist items={READINESS} /></span></State>
        <State name="loading"><span className="w-96"><ReadinessChecklist items={READINESS.map((i) => ({ ...i, state: 'checking' as const, detail: 'Checking' }))} /></span></State>
        <State name="empty"><span className="w-96"><ReadinessChecklist items={[]} /></span></State>
      </>
    ),
  },
  {
    id: 'steps', group: 'Status', title: 'Step progress (spool-up)', kit: ['StepProgress', 'spoolUpSteps', 'SeatSpoolUp', 'seatSteps', 'personaFlow'],
    render: () => (
      <>
        <State name="a persona's one flow: booting (one CLI still starting)"><span className="w-96"><StepProgress steps={personaFlow(seatsAt('briefed', 'starting', null), 'waiting')} /></span></State>
        <State name="a persona's one flow: loading (all briefed, checking in)"><span className="w-96"><StepProgress steps={personaFlow(seatsAt('ready', 'briefed', 'briefed'), 'waiting')} /></span></State>
        <State name="a persona's one flow: ready (the voice was heard)"><span className="w-96"><StepProgress steps={personaFlow(seatsAt('ready', 'ready', 'ready'), 'spoke')} /></span></State>
        <State name="idle (off)"><span className="w-96"><StepProgress steps={spoolUpSteps([], 'off')} /></span></State>
        <State name="loading (seats briefing)"><span className="w-96"><StepProgress steps={spoolUpSteps(['briefed', 'starting', 'starting'], 'waiting')} /></span></State>
        <State name="loading (checked in, waiting for the voice)"><span className="w-96"><StepProgress steps={spoolUpSteps(['ready', 'ready', 'silent'], 'waiting')} /></span></State>
        <State name="warning (ready: the voice never spoke)"><span className="w-96"><StepProgress steps={spoolUpSteps(['ready', 'ready', 'ready'], 'unheard')} /></span></State>
        <State name="active (ready: the voice spoke)"><span className="w-96"><StepProgress steps={spoolUpSteps(['ready', 'ready', 'ready'], 'spoke')} /></span></State>
        <State name="error"><span className="w-96"><StepProgress steps={[{ id: 'a', label: 'Briefed', state: 'done' }, { id: 'b', label: 'Checked in', state: 'failed' }, { id: 'c', label: 'Ready', state: 'pending' }]} /></span></State>
        <State name="per seat: idle (off)"><span className="w-[28rem]"><SeatSpoolUp seats={seatsAt(null, null, null)} voice="off" /></span></State>
        <State name="per seat: spooling up"><span className="w-[28rem]"><SeatSpoolUp seats={seatsAt('briefed', 'starting', null)} voice="waiting" /></span></State>
        <State name="per seat: checked in, the Brain waits for the voice"><span className="w-[28rem]"><SeatSpoolUp seats={seatsAt('ready', 'ready', 'ready')} voice="waiting" /></span></State>
        <State name="per seat: all three ready"><span className="w-[28rem]"><SeatSpoolUp seats={seatsAt('ready', 'ready', 'ready')} voice="spoke" /></span></State>
        <State name="per seat: a seat went silent"><span className="w-[28rem]"><SeatSpoolUp seats={seatsAt('ready', 'ready', 'silent')} voice="spoke" /></span></State>
        <State name="one seat's steps"><span className="w-96"><StepProgress steps={seatSteps({ id: 'chat', label: 'Chat', step: 'briefed' }, 'waiting')} /></span></State>
        <State name="column (the guidance)"><span className="w-80"><StepProgress layout="column" steps={[{ id: '1', label: 'Create a persona', detail: 'Its CLI and mentions.', state: 'done' }, { id: '2', label: 'Start it', state: 'active' }, { id: '3', label: 'Go live', state: 'pending' }]} /></span></State>
      </>
    ),
  },

  {
    id: 'banner', group: 'Messaging', title: 'Action banner', kit: ['ActionBanner'],
    render: () => (
      <>
        <State name="error (action needed)"><span className="w-full"><ActionBanner title="Streamer.bot is not connected" body="Chat replies wait until it connects." action={{ label: 'Set up', icon: 'link' }} /></span></State>
        <State name="warning"><span className="w-full"><ActionBanner tone="attention" title="OBS is not answering" body="The overlay still draws." action={{ label: 'Check OBS' }} /></span></State>
        <State name="loading"><span className="w-full"><ActionBanner title="Streamer.bot is not connected" action={{ label: 'Reconnecting', loading: true }} /></span></State>
        <State name="info"><span className="w-full"><ActionBanner tone="info" title="No persona is on" body="Start one from its card." /></span></State>
      </>
    ),
  },
  {
    id: 'drawer', group: 'Messaging', title: 'Notification drawer', kit: ['NotificationDrawer'],
    render: () => (
      <>
        <State name="active (new and earlier)"><NotificationDrawer notices={NOTICES} onClose={noop} /></State>
        <State name="idle (all read)"><NotificationDrawer notices={NOTICES.map((n) => ({ ...n, read: true }))} onClose={noop} /></State>
        <State name="empty"><NotificationDrawer notices={[]} onClose={noop} /></State>
      </>
    ),
  },
  {
    id: 'bell', group: 'Messaging', title: 'Notification bell', kit: ['NotificationBell'],
    render: () => (
      <>
        <State name="active (unread notices; press it)"><span className="h-96 w-full flex justify-end"><NotificationBell notices={NOTICES} /></span></State>
        <State name="idle (nothing unread)"><NotificationBell notices={NOTICES.map((n) => ({ ...n, read: true }))} /></State>
        <State name="empty"><NotificationBell notices={[]} /></State>
      </>
    ),
  },
  {
    id: 'empty', group: 'Messaging', title: 'Empty state', kit: ['EmptyState'],
    render: () => (
      <>
        <State name="empty"><span className="w-80"><EmptyState icon="chat" title="No chat yet" body="Start your next stream to see chat here." /></span></State>
        <State name="with an action (the add tile)"><span className="w-80"><EmptyState icon="plus" title="New persona" body="Create another AI companion." action={<Btn variant="secondary">Create</Btn>} /></span></State>
      </>
    ),
  },

  {
    id: 'card', group: 'Layout', title: 'Card shell', kit: ['Card'],
    render: () => (
      <>
        <State name="idle"><span className="w-96"><Card icon="layers" title="Memory" subtitle="Your companion's long-term context.">Body slot.</Card></span></State>
        <State name="with aside and actions"><span className="w-96"><Card icon="paw" title="Companion" subtitle="On-stream co-host." aside={<StatusPill tone="ok" label="Available" />} actions={<Btn variant="primary">Act</Btn>}>Body slot.</Card></span></State>
        <State name="loading"><span className="w-96"><Card icon="chat" title="Chat" subtitle="Loading the desk." loading /></span></State>
        <State name="empty"><span className="w-96"><Card icon="chat" title="Recent activity"><EmptyState title="No recent activity yet" /></Card></span></State>
        <State name="folded (press the header), saying what matters while closed"><span className="w-96"><Card icon="check" title="At a glance" subtitle="Folded cards keep one line." open={false} collapsed={<span className="flex flex-wrap gap-1.5"><StatusPill tone="ok" label="Twitch" /><StatusPill tone="ok" label="OBS" /><StatusPill tone="warning" label="Chat idle" /></span>}>Body slot.</Card></span></State>
        <State name="a control in the header keeps its own press"><span className="w-96"><Card icon="mic" title="Voice" aside={<Btn variant="secondary">Test</Btn>}>Pressing Test never folds the card.</Card></span></State>
        <State name="a section inside a card folds by itself"><span className="w-96"><Card icon="layers" title="What it remembers"><Collapsible id="kit.demo.people" title="People" aside="2" store={null}><p className="text-body text-ink">Sam</p></Collapsible><Collapsible id="kit.demo.games" title="Games" aside="1" store={null}><p className="text-body text-ink">Zelda</p></Collapsible></Card></span></State>
        <State name="the plain shell (never folds)"><span className="w-96"><Card icon="layers" title="A plain card" collapsible={false}>Body slot.</Card></span></State>
        <State name="the attention tone (a card that waits on the person: a Brain's start-up question)"><span className="w-96"><Card tone="attention" collapsible={false} title="Claude is asking whether to trust a folder." actions={<Btn variant="primary" icon={<Icon name="terminal" />}>Answer it in the CLI</Btn>}><span className="text-caption text-ink-muted">The Brain waits for your answer. Nakama never answers it for you.</span></Card></span></State>
      </>
    ),
  },
  {
    id: 'list-row', group: 'Layout', title: 'List row', kit: ['ListRow'],
    render: () => (
      <>
        <State name="idle"><span className="w-[28rem]"><ListRow icon="layers" title={HELPERS[2]!.title} detail={HELPERS[2]!.detail} state={{ tone: 'idle', label: 'Idle' }} action={<IconBtn icon="terminal" label="Open" variant="secondary" />} /></span></State>
        <State name="two actions (a helper's Start and Open CLI)"><span className="w-[28rem]"><ListRow icon="layers" title={HELPERS[2]!.title} detail={HELPERS[2]!.detail} state={{ tone: 'idle', label: 'Idle' }} action={<><IconBtn icon="play" label="Start" variant="secondary" /><IconBtn icon="terminal" label="Open CLI" variant="secondary" /></>} /></span></State>
        <State name="active"><span className="w-[28rem]"><ListRow icon="chat" title="Chat" detail={HELPERS[0]!.detail} state={{ tone: 'ok', label: 'Ready' }} /></span></State>
        <State name="loading"><span className="w-[28rem]"><ListRow icon="star" title="Events" detail="Starting its CLI" state={{ tone: 'loading', label: 'Starting' }} /></span></State>
        <State name="warning"><span className="w-[28rem]"><ListRow icon="star" title="Events" detail="Checked in earlier, not heard from since" state={{ tone: 'warning', label: 'Silent' }} /></span></State>
        <State name="a setting (its control is the action, the sentence wraps)"><span className="w-80"><ListRow icon="moon" title="Quiet hours" detail="No idle thoughts or alert reactions. Talking still works." wrap action={<Toggle checked={false} label="Quiet hours" />} /></span></State>
        <State name="a setting with a control below"><span className="w-80"><ListRow icon="expand" title="Size" detail="Make your companion smaller or larger on screen." wrap below={<Slider label="Companion size" value={100} min={50} max={200} format={(v) => `${v}%`} />} /></span></State>
      </>
    ),
  },
  {
    id: 'nav', group: 'Layout', title: 'Nav rail', kit: ['NavRail'],
    render: () => (
      <>
        <State name="side"><span className="w-full h-96 flex border border-line rounded-card overflow-hidden"><NavRail items={NAV} active="overview" /></span></State>
        <State name="top"><span className="w-full border border-line rounded-card overflow-hidden"><NavRail items={NAV} active="personas" layout="top" /></span></State>
      </>
    ),
  },
  {
    id: 'page', group: 'Layout', title: 'Page', kit: ['Page'],
    render: () => (
      <State name="idle (a header, a banner, a grid of cards)">
        <span className="w-full border border-line rounded-card overflow-hidden">
          <Page title="Overview" subtitle="Live state of your daemon, Streamer.bot link, and personas." aside={<NotificationBell notices={NOTICES} />}>
            <ActionBanner tone="info" title="A screen's one banner" body="It is the first block under the header when something needs the person." />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter">
              <Card icon="layers" title="A card" subtitle="Blocks sit a gutter apart." />
              <Card icon="settings" title="Another card" subtitle="The page sets the padding, never the card." />
            </div>
          </Page>
        </span>
      </State>
    ),
  },
  {
    id: 'page-header', group: 'Layout', title: 'Page header', kit: ['PageHeader'],
    render: () => <State name="idle"><span className="w-full"><PageHeader title="Overview" subtitle="Live state of your daemon, Streamer.bot link, and personas." aside={<IconBtn icon="bell" label="Notifications" variant="secondary" badge={2} />} /></span></State>,
  },
  {
    id: 'collapsible', group: 'Layout', title: 'Collapsible', kit: ['Collapsible'],
    render: () => <State name="idle"><span className="w-96"><Collapsible id="kit.demo" title="Section" aside="a short line" store={null}><p className="text-body text-ink">Body.</p></Collapsible></span></State>,
  },

  {
    id: 'toggle', group: 'Controls', title: 'Toggle', kit: ['Toggle'],
    render: () => (
      <>
        <State name="idle (off)"><Toggle checked={false} label="Quiet hours" /></State>
        <State name="active (on)"><Toggle checked label="Quiet hours" /></State>
        <State name="the mic"><Toggle checked label="Mic" icon="mic" /><Toggle checked={false} label="Mic" icon="micOff" /></State>
        <State name="disabled"><Toggle checked={false} label="Quiet hours" disabled /></State>
        <State name="disabled, saying why (hover)"><Toggle checked={false} label="Mic" icon="micOff" disabled hint="Start the persona before talking" /></State>
      </>
    ),
  },
  {
    id: 'slider', group: 'Controls', title: 'Slider', kit: ['Slider'],
    render: () => (
      <>
        <State name="idle"><span className="w-80"><Slider label="Size" value={100} min={50} max={200} format={(v) => `${v}%`} icon="expand" /></span></State>
        <State name="disabled"><span className="w-80"><Slider label="Volume" value={70} icon="volume" disabled /></span></State>
        <State name="saved on release (onCommit)"><span className="w-80"><CommitSlider /></span></State>
      </>
    ),
  },
  {
    id: 'chips', group: 'Controls', title: 'Filter chips', kit: ['FilterChips'],
    render: () => (
      <>
        <State name="active (All)"><FilterChips label="Platform" chips={PLATFORM_CHIPS} value="all" /></State>
        <State name="active (one platform)"><FilterChips label="Platform" chips={PLATFORM_CHIPS} value="twitch" /></State>
      </>
    ),
  },
  {
    id: 'segmented', group: 'Controls', title: 'Segmented', kit: ['Segmented'],
    render: () => (
      <>
        <State name="idle"><Segmented label="Energy" choices={[{ id: 'calm', label: 'Calm' }, { id: 'lively', label: 'Lively' }, { id: 'hype', label: 'Hype' }]} value="lively" isDefault onPick={noop} /></State>
        <State name="label hidden (the row names it)"><Segmented label="Theme" hideLabel choices={[{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }, { id: 'purple', label: 'Purple' }]} value="dark" isDefault onPick={noop} /></State>
        <State name="disabled (not known yet)"><Segmented label="Voice output" choices={[{ id: 'here', label: 'Here' }, { id: 'obs', label: 'Through OBS' }, { id: 'both', label: 'Both' }]} value={null} isDefault={false} disabled onPick={noop} /></State>
      </>
    ),
  },
  {
    id: 'broadcast', group: 'Controls', title: 'Broadcast bar', kit: ['BroadcastBar'],
    render: () => (
      <>
        <State name="idle"><span className="w-full"><BroadcastBar mode="on" output="here" talking={false} speaking={false} /></span></State>
        <State name="active (talking, speaking)"><span className="w-full"><BroadcastBar mode="on" output="both" talking speaking /></span></State>
        <State name="warning (muted)"><span className="w-full"><BroadcastBar mode="muted" output="obs" talking={false} speaking={false} /></span></State>
        <State name="disabled (voice off)"><span className="w-full"><BroadcastBar mode="off" output="here" talking={false} speaking={false} /></span></State>
        <State name="compact (the voice output card)"><span className="w-96"><BroadcastBar compact mode="on" output="here" talking={false} speaking={false} /></span></State>
      </>
    ),
  },

  {
    id: 'chat-line', group: 'Stream', title: 'Chat line and route tag', kit: ['ChatLine', 'RouteTag'],
    render: () => (
      <>
        <State name="every route">{CHAT_ROUTES.map((r) => <RouteTag key={r} route={r} />)}</State>
        {CHAT.map((c) => <State key={c.id} name={`${c.route}${c.reason ? ` (${c.reason})` : ''}`}><span className="w-[32rem]"><ChatLine {...c} /></span></State>)}
        <State name="with its answer, flags and actions"><span className="w-[32rem]"><ChatLine displayName="PixelHaze (sample)" platform="twitch" message="@tovar what are you playing?" ts={T0} route="posted" reason="Posted to chat" reply={{ by: 'Tovar (sample)', text: 'A cozy farming game tonight!' }} flags={['First time']} actions={<><Btn size="sm">Hide line</Btn><Btn size="sm">Hide user</Btn></>} /></span></State>
      </>
    ),
  },
  {
    id: 'event-row', group: 'Stream', title: 'Event row', kit: ['EventRow'],
    render: () => (
      <>
        {EVENTS.map((e) => <State key={e.id} name={`${e.urgency}${e.test ? ' (test)' : ''}`}><span className="w-[28rem]"><EventRow {...e} /></span></State>)}
        <State name="no urgency known"><span className="w-[28rem]"><EventRow kind="follow" user="Quiet (sample)" platform="kick" time="12:08" /></span></State>
        <State name="an unknown kind"><span className="w-[28rem]"><EventRow kind="hypetrain" user="Crowd (sample)" platform="twitch" time="12:09" urgency="queued" /></span></State>
      </>
    ),
  },
  {
    id: 'no-entry', group: 'Stream', title: 'No-entry mark', kit: ['NoEntryMark'],
    render: () => (
      <>
        <State name="a box (the face cam)"><span className="relative block w-64 h-36"><NoEntryMark label="No movement" /></span></State>
        <State name="a circle (a drawn zone)"><span className="relative block w-36 h-36"><NoEntryMark label="No movement" shape="circle" /></span></State>
      </>
    ),
  },

  {
    id: 'art', group: 'Companion', title: 'Companion art slot', kit: ['CompanionArt'],
    render: () => (
      <>
        <State name="portrait, by companion id">{COMPANION_IDS.map((id) => <CompanionArt key={id} companion={id} />)}</State>
        <State name="active (selected)"><CompanionArt companion="dragon" selected /></State>
        <State name="loading"><CompanionArt companion="fox" loading /></State>
        <State name="sizes"><CompanionArt companion="fox" size="sm" /><CompanionArt companion="fox" size="md" /></State>
        <State name="hero"><span className="w-80"><CompanionArt companion="dragon" pose="hero" size="lg" /></span></State>
        <State name="resting"><span className="w-80"><CompanionArt companion="fox" pose="resting" size="lg" /></span></State>
        <State name="an unknown id"><CompanionArt companion="newcomer" /></State>
      </>
    ),
  },
  {
    id: 'presence', group: 'Companion', title: 'Companion presence', kit: ['CompanionPresence'],
    render: () => (
      <>
        {COMPANION_IDS.map((id) => (
          <State key={id} name={`${id}: asleep (not running), awake (running)`}>
            <span className="w-80"><CompanionPresence companion={id} awake={false} /></span>
            <span className="w-80"><CompanionPresence companion={id} awake /></span>
          </State>
        ))}
        <State name="an unknown id"><span className="w-80"><CompanionPresence companion="newcomer" awake={false} /></span></State>
      </>
    ),
  },
  {
    id: 'persona-card', group: 'Companion', title: 'Persona card', kit: ['PersonaCard'],
    render: () => (
      <>
        <State name="idle (stopped)"><span className="w-[28rem]"><PersonaCard {...PERSONAS[1]!} /></span></State>
        <State name="loading (spawning)"><span className="w-[28rem]"><PersonaCard {...p0} state="spawning" seats={seatsAt('briefed', 'starting', 'starting')} /></span></State>
        <State name="active (running, waiting for the voice)"><span className="w-[28rem]"><PersonaCard {...p0} /></span></State>
        <State name="error"><span className="w-[28rem]"><PersonaCard {...p0} state="error" seats={[]} voice="off" detail="The CLI exited (code 1)." /></span></State>
        <State name="ready (the voice spoke), with its pid and Delete"><span className="w-[28rem]"><PersonaCard {...p0} voice="spoke" pid={4242} onDelete={() => undefined} /></span></State>
        <State name="a status line (warming up), not an error"><span className="w-[28rem]"><PersonaCard {...p0} voice="waiting" detail="Warming up: its first reply is being paid ahead." detailTone="muted" /></span></State>
        <State name="held (another persona is turning on); the mic waits for its persona"><span className="w-[28rem]"><PersonaCard {...PERSONAS[1]!} powerDisabled micDisabled micHint="Start the persona before talking" onDelete={() => undefined} /></span></State>
      </>
    ),
  },
  {
    id: 'book-page', group: 'Companion', title: 'Book page', kit: ['BookPage'],
    render: () => <CopyBookPage />,
  },
  {
    id: 'pro-badge', group: 'Companion', title: 'Pro badge', kit: ['ProBadge'],
    render: () => <State name="idle"><ProBadge /></State>,
  },

  { id: 'mock-overview', group: 'Mock screens', title: 'Overview', mock: true, render: () => <OverviewMock /> },
  { id: 'mock-personas', group: 'Mock screens', title: 'Personas', mock: true, render: () => <PersonasMock /> },
  { id: 'mock-streamer', group: 'Mock screens', title: 'Streamer', mock: true, render: () => <StreamerMock /> },
];

// memory-slice: the Memory screen's gallery pages, placed before the mock screens (which stay last).
import { MEMORY_ENTRIES } from './memoryEntries.tsx';
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'mock-overview'), 0, ...MEMORY_ENTRIES);

// The form controls (Settings): placed in the Controls group, after Segmented.
import { FORM_ENTRIES, MAP_ENTRIES, TABLE_ENTRIES, TAB_ENTRIES } from './formEntries.tsx';
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'segmented') + 1, 0, ...FORM_ENTRIES);
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'page-header') + 1, 0, ...TAB_ENTRIES);
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'facts') + 1, 0, ...TABLE_ENTRIES);
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'text-link') + 1, 0, ...MAP_ENTRIES);

// The Settings screen's frame (row group, setting row, danger zone): placed in the Layout group, after Tabs.
import { CHIP_ENTRIES, FOLD_ENTRIES } from './foldEntries.tsx';
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'card') + 1, 0, ...FOLD_ENTRIES);
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'status') + 1, 0, ...CHIP_ENTRIES);
import { SETTINGS_ENTRIES } from './settingsEntries.tsx';
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'tabs') + 1, 0, ...SETTINGS_ENTRIES);

// The modal and the "are you sure": placed in the Messaging group, after Empty state.
import { DIALOG_ENTRIES } from './dialogEntries.tsx';
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'empty') + 1, 0, ...DIALOG_ENTRIES);

// A stream overlay's preview: placed in the Stream group, after the no-entry mark.
import { FRAME_ENTRIES } from './frameEntries.tsx';
ENTRIES.splice(ENTRIES.findIndex((e) => e.id === 'no-entry') + 1, 0, ...FRAME_ENTRIES);
