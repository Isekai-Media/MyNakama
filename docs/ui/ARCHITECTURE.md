# How Nakama's app UI is put together

Read this before you write or change any screen. It says which layer owns what, so you know where a line of code
belongs before you write it. The step-by-step recipe for a change is [CHANGE_WORKFLOW.md](./CHANGE_WORKFLOW.md).
How things look (type, spacing, colour roles, every component's rules) is the kit's
[SPEC.md](../../packages/kit/SPEC.md).

## The one rule

**A screen is built from the kit, and from nothing else.** The kit (`packages/kit`) is the library: every button,
card, row, banner, status mark and control lives there, once, with a page in its gallery. A screen arranges kit
components and feeds them data. If a screen needs something the kit lacks, it is added to the kit first, then used.

A script enforces this (`packages/ui/scripts/check-ui.mjs`); it runs in the ui's build and in its tests.

## The layers

```
daemon ──HTTP / WebSocket──▶ api + store + hooks ──▶ adapter ──▶ kit component
        (@nakama/contracts)      (state)             (pure)       (the look)
                                        ▲                               │
                                        └────────── callbacks ──────────┘
```

| Layer | Where | Owns | Never |
|---|---|---|---|
| **Kit** | `packages/kit` | How everything looks and behaves: tokens, themes, components, the gallery, SPEC.md | Imports the app, the daemon or the contracts. Holds app state. Makes a call |
| **State** | `packages/ui/src/api`, `store`, `hooks`, `lib` | Talking to the daemon, keeping what it said, plain logic | Markup, class names |
| **Adapters** | `packages/ui/src/adapters` | Turning what the daemon says into what a kit component takes: the words, the tone, the order | React, a store, a hook, a call, a browser object. Types may be imported from anywhere |
| **Shell** | `packages/ui/src/shell`, `components/Layout.tsx` | The frame every screen sits in: the nav, the page header, the one banner, the bell | A screen's content |
| **Screens** | `packages/ui/src/pages` | Which kit components a screen shows, in what layout, fed by which state | A look of its own: no fill, border, radius, shadow, colour, raw text size, raw `<button>` or `<input>` |

Each layer is small on purpose. The kit can be seen and tried alone in its gallery. An adapter is a function, so its
tests need no browser. A screen is short enough to read in one sitting, because the decisions were made below it.

## The kit is the library

- Run `pnpm --filter @nakama/kit gallery` to see every component in every state, in each theme. If port 6106 is
  taken, set `NAKAMA_KIT_PORT`.
- SPEC.md is the design standard: the type scale, spacing, the colour roles (`surface`, `ink`, `line`, `action`,
  `ok`, `attention`, `info`, `accent`), when to use which component, and what to avoid. Its **Adoption notes**
  table maps each component to the Nakama data it shows and the adapter that feeds it.
- A component takes data through typed props and reports through callbacks. Its look is its own: a screen never
  restyles one. A new look is a new prop in the kit. `className`, where a component takes it, only says where the
  component sits in the screen's grid (a column span).
- The gallery's mock screens (`packages/kit/gallery/mocks`) show whole screens built from the kit with sample data.
  A new screen design starts there.

## The shell: every screen's frame

`components/Layout.tsx` renders the nav beside the screen. `shell/AppNav.tsx` is the kit's `NavRail`, fed by the nav
list in `lib/nav.ts`, with the companion's presence at its foot (asleep, or awake when the stream is live and OBS is
connected).

**Every screen is one `AppPage`** (`shell/AppPage.tsx`):

```tsx
<AppPage
  title="Personas"
  subtitle="Who speaks for you."
  status={<StatusPill tone="ok" label="2 on" />}   // optional: screen-wide status, in the header
  lead={...}                                        // optional: a block that stays above the banner
  issues={screenIssues}                             // optional: this screen's own problems, most pressing first
>
  {/* the screen: a grid of kit components */}
</AppPage>
```

`AppPage` places the page padding, the header, the bell and the banner. **A screen never places a
banner or a bell.** It hands `AppPage` its own issues; `AppPage` adds the app-wide ones (the daemon is away,
Streamer.bot is not connected, OBS needs its password) and applies one rule, written once in `adapters/issues.ts`:

- the first issue that needs the person is the screen's **one banner**, with **one** action;
- every other issue waits behind the **bell**;
- no issue is shown twice.

An issue is a `SystemIssue`: `{ id, severity, title, detail, fix?: { label, icon, to } }`, where `to` is the app
route that fixes it. Something that is merely off (OBS not open) is not an issue; it stays on its tile.

## A screen

`pages/Overview.tsx` is the model. A screen file is composition only: it reads the state it needs for layout
decisions, and returns one `AppPage` holding a grid of blocks.

- A block bigger than a few lines is its own file under `pages/<screen>/` (`pages/overview/CompanionCard.tsx`). A
  block reads its own state, calls its adapter, and returns kit components. It takes `className` only to pass its
  grid position to the kit's `Card`.
- What a screen file may write itself: **layout** (`grid`, `flex`, `gap-*`, `col-span-*`, `p-*`, `m-*`, `w-*`,
  `min-w-0`, breakpoints) and **plain text** in one type role and one ink role
  (`<span className="text-caption text-ink-muted">`). Everything else is a kit component.
- A decision about data (which word a state gets, which tone, what comes first, when a button is disabled) belongs
  in an adapter, where a test pins it. `adapters/power.ts` decides what the power button shows; the card only
  passes it on.

Adapters in the app today:

| Adapter | Turns | Into |
|---|---|---|
| `adapters/links.ts` | the daemon link, Streamer.bot's state, the OBS snapshot | `ConnectionTile` props |
| `adapters/issues.ts` | the same links | `SystemIssue[]`, then the banner and the bell's notices |
| `adapters/helpers.ts` | a persona's CLI seats (`CliInfo`) | `ListRow` props and a status |
| `adapters/power.ts` | a persona's runtime state | `PowerControl` state, its pill, the persona picker's choices |
| `adapters/chatRoute.ts` | a chat line's `reply.*` views and its hidden mark | `ChatLine` props with its route (slice D): posted, spoken, held, dropped, hidden, working, seen |
| `adapters/streamer.ts` | the chat buffer, alerts, the glance reads, the voice's state | `FilterChips`, `EventRow`, `FactList` props, the Streamer.bot pill, the Listen row's words |

## Themes

The kit ships the themes (dark, light, purple) as CSS variables under `[data-theme]`. The app takes them with one
import in `styles/globals.css` and applies one by setting `data-theme` on `<html>` (`lib/theme.ts`). Dark is the
default; the choice is kept per viewer, and it is made in one place: Settings → More → Appearance
(`pages/settings/rows/ThemeRow.tsx`), never in a page header. Because components name colour **roles**, never colours,
every screen built from the kit re-themes with no work. A frame whose storage refuses (the studio's sandboxed stage
preview) gets the default through `themeStore()`, never an error.

## Screens not yet rebuilt

`check-ui` reads every file under `packages/ui/src`. A file not yet rebuilt
from the kit is on its `EXEMPT` list with the reason (the Companion Studio, Open CLI, the persona editor, the first run,
the OBS overlays, the engine's panels); it may still lay itself out by hand, but every colour in it is already a kit
role (`bg-surface`, `text-ink-muted`), and the older `nakama-*` names cannot come back. The list only shrinks: a
listed file that passes fails the check until it comes off.

## Paths on screen

No screen shows a raw path (no home folder or user name on screen). A path is
said through `lib/displayPath.ts`: `Nakama folder › …`, `Nakama data › …`, else its last part. `check-ui` holds this:
a JSX child or prop value that names a path (`dataDir`, `view.root`, `entry.path`, `logFolder(dataDir)`) fails
unless it goes through `displayPath`, a `show…` helper built on it, or `lastSegment`. A `key` is not on screen.

## Tests

- **Kit:** `pnpm --filter @nakama/kit test`. Components are called as functions and their output read; no browser.
  The suite also pins the kit's own rules (tokens only, everything exported, every component has a gallery page and
  a purpose line in SPEC.md, nothing imported from the app).
- **Adapters:** plain function tests beside each adapter (`adapters/*.test.ts`). A new rule about data gets its test
  here.
- **The rules:** `shell/adoption.test.ts` runs `check-ui` and pins what each rule catches.
- **A screen in a browser:** `scripts/film/capture/capture.mjs` opens the built app in headless Chromium with the daemon's
  answers supplied by a scenario file, takes a picture per size, and fails on a script error, sideways overflow, a
  missing picture, or a wrong count of kit components. No daemon is needed and none is touched.
