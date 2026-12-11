# Nakama design spec

This is the standard for every Nakama screen. Every value here is a token in `src/theme/`. A component uses the
tokens and nothing else, and the gallery's **Type scale** and **Tokens** pages render from the token files, so they
always show what ships. A raw value outside these scales (a hex, an `rgb()`, a `13px`) is a review finding, and
`test/purity.test.ts` fails on most of them.

## Building Nakama's UI: the kit only

- New UI in Nakama is built from `packages/kit` only. A screen in `packages/ui` places kit components and writes
  layout and plain text; anything with a look of its own (a fill, a border, a radius, a colour, a type size, a raw
  `<button>`, `<input>`, `<select>`, `<a>`, `<img>` or `<svg>`) is a kit component.
- A missing piece goes into the kit first: the component, its gallery page and its lines in this spec, proven by the
  kit's tests, then placed on the screen (`docs/ui/CHANGE_WORKFLOW.md`, the five steps).
- Colours live in the kit's themes only (`src/theme/themes/`, and `src/theme/terminal.ts` for a CLI's terminal); a
  stylesheet in the app names a theme variable, and the desktop window's colour is the dark theme's `--c-bg`.
- `check-ui` (`packages/ui/scripts/check-ui.mjs`) enforces it on every file in `packages/ui/src`, in the ui's build
  and in its tests. A file that cannot pass yet sits on the script's `EXEMPT` list with its reason; the list only
  shrinks, because a listed file that passes fails the check until it comes off.
- What `check-ui` does not catch: a stylesheet can still give an element a border, a radius or a fill through theme
  variables (a raw `<Link>` with its own class, styled in a `.css`), because the guard reads colours in stylesheets,
  not looks; that is caught by review, not by the guard.

## Themes

Every theme sets the same `--c-*` variables in one file under `src/theme/themes/`, and the registry
`themes/index.css` lists them in order. A theme changes every colour, tint, border and shadow at once, because
components only ever name a **role** (below), never a colour or a theme.

| Theme | `data-theme` | Look |
|---|---|---|
| Dark (default) | `dark` | The app's dark look today, by value (`ui/src/styles/globals.css@8f73630`) |
| Light | `light` | Concept 02, Companion Lounge: ivory, sage and apricot |
| Purple | `purple` | Concept 03, Broadcast Desk: aubergine and lavender |

A fourth theme is one new token file plus one line in `themes/index.css` (README, Add a theme).

## Colour roles

| Role (utility) | Variable | Use |
|---|---|---|
| `canvas` | `--c-bg` | The page behind everything |
| `surface` | `--c-panel` | A card |
| `surface-raised` | `--c-panel-2` | A control or a row inside a card |
| `line` | `--c-border` | Hairlines and outlines |
| `ink` / `ink-muted` | `--c-text` / `--c-muted` | Body text / captions and idle states |
| `accent` / `accent-2` | `--c-accent` / `--c-accent-2` | The primary action and the selected thing / a second highlight (stream events) |
| `on-accent` | `--c-on-accent` | Text on a solid accent or action fill |

### Status roles

| Role | Variable | Means | Use it for |
|---|---|---|---|
| `ok` | `--c-ok` | Working as it should | Connected, ready, spoken |
| `attention` | `--c-warn` | Worth a look; nothing is blocked | Held lines, a silent seat, OBS not checked |
| `action` | `--c-err` | Action needed, or an error | A broken link, a failed start, the danger button |
| `info` | `--c-info` | News, with no judgement | Queued events, a build note |

**Action needed lives in one place:** the screen's single **ActionBanner**, under the header, with one action. Any
other notice waits in the **NotificationDrawer** behind the bell. Stream events (follows, subs, raids, cheers) are
never notices; they have their own card of **EventRow**s. Inactivity (a persona that is off) is idle, never an error.

## Type scale

| Role | Utility | Size | Line height | Weight |
|---|---|---|---|---|
| Page title | `text-page-title` | 1.75rem (28px) | 2.25rem | 700 |
| Section header (card title) | `text-section` | 1.125rem (18px) | 1.625rem | 600 |
| Card header (a tile's or row's name) | `text-card-title` | 0.9375rem (15px) | 1.375rem | 600 |
| Body | `text-body` | 0.875rem (14px) | 1.25rem | 400 (a component may set medium) |
| Caption | `text-caption` | 0.75rem (12px) | 1rem | 400 |
| Eyebrow (uppercase labels) | `text-eyebrow` | 0.625rem (10px) | 1.5 | 600 |
| Badge | `text-badge` | 0.5625rem (9px) | 1.5 | 700 |
| Mono | `text-mono` + `font-mono` | 0.8125rem (13px) | 1.25rem | 400 |

## Spacing

The 4px step (`--spacing: 0.25rem`): use the Tailwind steps 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10 and 12. Named slots:
`card` 1.25rem (a card's padding), `card-gap` 1rem (between a card's header, body and actions), `row` 0.75rem (a list
row's padding), `gutter` 1.5rem (between cards in a grid).

## Radius

`rounded-control` 0.5rem (buttons, inputs, rows), `rounded-card` 0.875rem (cards, banners, tiles), `rounded-pill`
(pills, chips, toggles, dots).

## Border widths

Hair 1px (`border`) everywhere; strong 2px (`border-2`) only for a focus or selection ring that needs it. No other
width.

## Elevation

| Level | Utility | Use |
|---|---|---|
| Flat | none | Rows and controls inside a card |
| Control | `shadow-control` | A solid button |
| Raised | `shadow-raised` | A card |
| Overlay | `shadow-overlay` | The notification drawer, anything above the page |
| Glow | `shadow-glow` | A status dot |

Shadows take the theme's `--c-shadow`, so they change with the theme.

## Icon sizes

`Icon size="sm"` 0.875rem (inside a fact row), `md` 1rem (in a button), `lg` 1.25rem (in a row's well, an icon
button), `xl` 1.5rem (a card's or banner's icon).

## Card anatomy

```
┌ Card (p-card, rounded-card, border line, bg surface, shadow-raised) ──────────────┐
│ header:  [icon xl, accent]  Title (text-section)             [aside]  [fold ›]   │
│                             Subtitle (text-caption, ink-muted)                    │
│                             (closed only) the collapsed line                      │
│ ── gap card-gap ──                                                               │
│ body:    the content, its items 0.75rem apart                                     │
│ ── gap card-gap ──                                                               │
│ actions: (optional) a row of buttons, 0.5rem apart                                │
└──────────────────────────────────────────────────────────────────────────────────┘
```

The aside holds the card's own status (a pill) or one control (a toggle, an icon button). A card's status lives on
the card it belongs to, never in a strip elsewhere. `loading` keeps the header and pulses the body.

**The card folds, and it is the one base.** Every card folds by default: its header is the control (a native details
element, so the card holds no state and the page closes up by itself), and a press on a control in the header stays
that control's. With an `id` the card remembers, per viewer, how it was left. `collapsed` is the one line it says
only while closed (a few checks, a count). A screen that must stop a card's reads while it is closed holds the state
itself (`open`, `onToggle`). Every section card in the app is this card: a screen never builds a folding card of
its own. `collapsible={false}` is the plain shell, for a card that is the whole of what the screen shows.

**A card that waits on the person takes the attention tone.** `tone="attention"` draws its border in the attention
role instead of the line; nothing else about the card changes. It is for a card the person must act on before
something goes on (a Brain's start-up question). A screen never borders a card itself.

## Companion art

`CompanionArt` takes a **companion id** and a **pose** (`portrait`, `hero`, `resting`) and shows that companion's
own picture. It is a slot, never baked-in art. The pictures come from one map, `src/art/companions.ts`, keyed by the
shipped companions' ids (`dragon` and `fox`, from Nakama's `library/companions/index.json`).
The pictures are the illustration pack, compressed into `assets/companions/<id>-<pose>.webp`:
WebP with alpha, each sized to 2x the largest box the gallery renders its pose at in a 2560-wide layout (portrait
224 x 224, hero 1254 x 836, resting 1128 x 752; the set is about 0.7 MB). The full-size PNG originals are kept outside
this repo and are never committed here. Shown with `object-contain` on the companion's tinted shape. A companion or pose the map does not
know gets a token-tinted placeholder with its name.

**Reserved, not built:** a short looping clip per pose (a GIF or a short video) as a later `loop` property of the
slot, played when the companion is active and reduced motion is off.

## Gallery groups

The gallery's sidebar groups, and what each one is for. **The gallery renders this section as it is written:** each
`###` group below is that group's overview page, and each line under **Pages** is the one-sentence purpose shown
above that page's states. Edit the words here and the gallery follows; `test/docs.test.ts` fails if a sidebar group
has no section here or a page has no purpose line. Every group keeps the same four headings, in this order.

### Foundations

The building blocks under every component: the text sizes, the colours and spacing (the tokens), and the icons.
Nothing here is a component you place on a screen on its own. Read these pages before you build anything, so a new
screen speaks the same visual language as the rest.

#### When to use which

- **Type scale**: when you choose a text size; pick the role (page title, section, body, caption), never a size.
- **Tokens**: when you need a colour, a gap, a corner radius or a shadow; every value a component may use is listed.
- **Icons**: when a control or a row needs a symbol; use one from the set before you draw a new one.

#### Rules

- A component names a role (`text-ink-muted`, `bg-surface`), never a colour; the theme decides what the role looks like.
- Sizes and gaps come from the scales above; there are no in-between values.
- An icon always sits next to words or carries an accessible label; an icon alone never carries meaning.

#### Avoid

- A hex code, an `rgb()` value or a pixel size in a component.
- Picking a theme inside a component (for example, a style that only works on dark).
- A second icon for an idea the set already has a symbol for.

#### Pages

- **Type scale**: Every text role, its size and weight, drawn from the token file that ships.
- **Tokens**: Every colour role in every theme, plus the spacing, radius, border, shadow and icon scales.
- **Icons**: The full line-icon set, by the name you pass to `Icon`.

### Actions

The things a person presses to make something happen. A screen stays calm when it is always clear which press
matters most.

#### When to use which

- **Buttons**: for any action with words. Primary for the one main action, secondary for the others, quiet for
  low-stakes links, danger for an action that removes or breaks something.
- **Icon buttons**: for a small, well-known action where a symbol is enough (the bell, open a terminal); it still has
  a label for screen readers and a tooltip.
- **Power control**: to turn a companion on or off. Nothing else starts or stops one.

#### Rules

- One primary action per card. Everything else on the card is secondary or quiet.
- A button says what it does next, as a verb ("Start", "Set up"), never a state ("On").
- While the work it started is running, a button shows loading and takes no second press. The power control also
  takes `disabled` for a press held by other work.
- Danger is only for an action that removes, stops or breaks something; it never means "important".

#### Avoid

- Two primary buttons side by side.
- A switch and a button for the same on/off (the power control is the only one).
- An icon-only button for a rare or unclear action; give it words.

#### Pages

- **Buttons**: The one button for every action with words, in four kinds: primary, secondary, quiet and danger.
- **Icon buttons**: A square button with only an icon and a label for screen readers, with an optional count badge.
- **Power control**: The single control that turns a companion on or off, and says what a press will do next.

### Status

How the app says whether something is working. Status colours carry meaning, never decoration: green is working,
amber is worth a look, red is action needed, blue is news (see Status roles above).

#### When to use which

- **Status pill and dot**: to show one thing's state on that thing (a card, a row). The pill has words; the dot alone
  is for tight spaces where the words sit beside it.
- **Location chip**: in a page header, to say where something is kept on this computer and whether that is the
  default place or the person's own choice.
- **Connection tile**: for an outside service the app talks to (the Nakama daemon, Streamer.bot, OBS) and whether
  the link is up.
- **Data table**: for measurements compared across rows and columns (a start's steps and their times); a history
  is a timeline, a few facts are a fact list.
- **Fact list**: for facts read from a service (a version, a commit, a count), a label and its value each, when
  none of them is a pass or a fail.
- **Readiness checklist**: for "can I go live?": one line per thing a stream needs, with the overall verdict on top.
- **Step progress**: for a process that moves through known steps, such as a companion warming up after it is
  turned on.

#### Rules

- Status colours carry meaning, never decoration. A coloured pill always matches its words.
- A thing's status lives on the thing it belongs to, never in a separate strip elsewhere.
- Something that is simply off is idle (grey), never an error.
- A summary can never read better than its parts: one blocked item makes the whole checklist "Not ready".

#### Avoid

- Colour as the only signal; there are always words or a label too.
- Red for anything that does not need the person to act.
- Showing "Ready" before the last step has actually happened.

#### Pages

- **Status pill and dot**: A state in words with a coloured dot, or the dot alone, in every tone the kit knows.
- **Location chip**: Where something is saved, said small: the place, default or chosen, and a press that opens it.
- **Connection tile**: One outside service, what it is, and whether the app is connected to it.
- **Fact list**: Facts read from a service, a label and its value in words, unknown when the read failed.
- **Data table**: Measurements in rows and columns, the first column naming each row, scrolling inside itself.
- **Readiness checklist**: What a live stream needs, one line each, with a verdict that can never hide a blocked line.
- **Step progress (spool-up)**: Steps done, in progress and still to come, as a slim row on a card or a numbered column.

### Messaging

How the app tells the person something that is not a stream event: a problem to fix, a notice to read, or an empty
space waiting to be filled.

#### When to use which

- **Action banner**: when the person must do something for the app to work. It sits under the screen's header.
- **Notification drawer**: for every other notice (a link came back, a build note); it waits behind the bell.
- **Notification bell**: in every screen's page header, last on the right; it opens the drawer and counts what is unread.
- **Empty state**: when a card or list has nothing yet; it says what will appear and, if it helps, how to start.
- **Confirm dialog**: before something that cannot be undone (a delete, a rename that moves things), when the person
  must answer before anything else; it asks one question, lists what goes, and answers Yes or Cancel.
- **Dialog**: the modal the confirm dialog is built on; use it alone only for a must-read answer with one button ("it
  cannot be done now, and why"). Anything that can wait is a notice in the drawer instead.

#### Rules

- "Action needed" lives only in the action banner: one banner per screen, one issue, one action.
- Further issues wait in the notification drawer, newest first, until the banner's issue is fixed.
- An issue is shown once: the one the banner shows is never also a notice behind the bell.
- Stream events (follows, subs, raids, cheers) are never notices; they have their own list of event rows.
- An empty state tells the person what will fill the space, never just "Nothing here".
- A dialog is an `alertdialog` named by its title and described by its question; focus moves in, Tab stays inside,
  Escape cancels, and focus goes back to what opened it.
- A confirm dialog's Yes is the danger button and its Cancel takes the first focus, so a quick Enter never says yes.
- One dialog at a time; a click on the scrim does nothing, the person answers the dialog.

#### Avoid

- Two banners on one screen, or a banner with two buttons.
- A pop-up or toast for something the drawer can hold.
- An error colour on an empty list; empty is normal, not a problem.
- A hand-rolled `role="alertdialog"` row on a screen: every "are you sure" is the confirm dialog.
- A dialog for something that is not a question or cannot wait; a dialog that opens by itself while the person types.

#### Pages

- **Action banner**: The one place a screen says "action needed": one issue, one sentence of why, one button to fix it.
- **Notification drawer**: The panel behind the bell holding every system notice, new ones first.
- **Notification bell**: The header's bell with its unread count, and the drawer it opens under itself.
- **Empty state**: What a card shows when it has nothing yet, and what would fill it.
- **Confirm dialog**: The "are you sure" before an action that cannot be undone, with what goes, a danger Yes and a Cancel.
- **Dialog**: The modal shell over the page, with its focus trap and Escape, that the confirm dialog is built on.

### Layout

The frames content sits in: cards, rows, the navigation and the page heading. They set the rhythm of every screen.

#### When to use which

- **Card shell**: for one topic on a screen (memory, chat, quick settings), with a header, a body and optional actions.
- **Card columns**: for several cards side by side; each column is its own stack, so folding a card lets the cards
  under it move up.
- **Side panel**: for a secondary panel beside a working area (a log beside a terminal) that the person can fold to
  the edge to give the working area the room.
- **List row**: for one item in a list inside a card (a helper, a setting), with its state and its action (two at most, both the row's own). A
  setting's control is that action; a control that needs the full width (a slider) goes below the row's line.
- **Nav rail**: for moving between the app's main screens; a side rail on wide screens, a top bar otherwise.
- **Page**: once per screen, as its frame: it places the page header and sets the padding and the gap between blocks.
- **Page header**: inside the page (the page places it), for the title, one line of purpose and the screen-wide status or bell.
- **Tab bar**: for the sections of one screen that each have their own address (Settings: General, Streamer, Desktop).
- **Tabs**: for the panels of one card or area, switched in place with no address (the persona editor, the Studio).
- **Collapsible**: for a long card whose sections a person may want to fold away; it remembers what they closed.
- **Row group**: for naming a set of rows inside a card or on a settings screen (the Brain above the Helpers; a
  settings group); it draws no frame of its own.
- **Setting row**: for one setting on a settings screen: its label, a sentence of help, and its control.
- **Danger zone**: once, last, on a settings screen, for the actions that undo the person's choices (a reset).

#### Rules

- A card's header holds its icon, title and subtitle; the right side holds its own status or one control, no more.
- Cards keep the same padding and gaps everywhere (the card anatomy above); content never sets its own.
- A list row has one action on the right, or two that are the row's own (a helper's Start and Open CLI); the row
  spaces them. More than two is a card's actions row.
- A screen is one page: the page sets the padding and the gutter, and a screen adds only its blocks and their grid.
- A setting's sentence wraps; any other row's detail stays on one line and keeps its full text as a tooltip.
- A row that opens something (a Settings panel) is one press over its whole width (`onOpen`), ends in a chevron, and
  has no action of its own.
- A tab is a link to its section's address, and the one in use is marked; a choice that changes a setting is a
  segmented control, never tabs.
- In-place tabs keep one tab selected and focusable, and the arrow keys move the pick and the focus between them
  (Home and End jump to the first and last); the row scrolls sideways
  on a narrow window, or shares out the width (`fill`); `vertical` stands them in a column on the surface with a left
  edge, moved by the up and down arrows (the Studio's collapsed strip).
- On a phone the nav rail is a row of icons with the mark alone; every item fits at 390 px and keeps its label as its
  name.
- A loading card keeps its header and shows soft bars where the body will be.
- Cards side by side go in card columns, never in a grid of rows: a row is as tall as its tallest card, so a folded
  card would leave a hole. The screen says how many columns (`columnsForWidth` of the window).
- A list inside a card that can grow long (people, games, viewers) is a collapsible section of that card.
- A group of tabs that most people never need (a persona's helper CLIs) folds behind one named button at the end of
  the row (`more`); the group holding the selected tab always shows.
- A setting row's control sits on the right when the row is wide and drops under its words when it is narrow; a
  control that needs the full width (a slider, a folder) goes below. A locked row says why in its note.
- A settings screen's groups go in the settings grid, side by side when the grid is wide and stacked when it is not;
  the danger zone spans the whole width under them, and its buttons are the danger variant.
- The settings frame follows the width it is given (container queries), never the window's: a half-width column on a
  wide window reflows like a phone.

#### Avoid

- A card inside a card.
- A screen with no page header, or with two.
- A hand-built row, header or frame on a screen: a border, a fill or a radius written on a screen is a missing component.
- Collapsing something the person needs to see to act.

#### Pages

- **Card shell**: The frame for one topic: header with icon, title and status, a body, and an optional actions row; it folds from its header.
- **Card columns**: Cards dealt across columns that are each their own stack, so the page closes up when a card folds.
- **Side panel**: A panel beside a working area that folds to a slim strip at the edge and comes back on a press.
- **List row**: One item in a list: an icon, a title, a detail line, its state and one action.
- **Nav rail**: The app's navigation between its main screens, as a side rail or a top bar.
- **Page**: A screen's frame, holding its one header and its blocks at the page's padding and gutter.
- **Page header**: A screen's title and its one-line purpose, with room for the screen-wide status on the right.
- **Tab bar**: A screen's sections as a row of linked tabs, with the one in use marked.
- **Tabs**: The panels of one area as a row of tabs switched in place, one selected, the arrow keys (and Home and End) moving the pick and the focus. Given an `idPrefix`, each tab names the panel it controls (`tabId`, `tabPanelId`), and the screen's panel takes those ids.
- **Collapsible**: A section that folds open and closed and remembers, per viewer, how it was left.
- **Settings**: A settings screen's frame: the tab bar, named groups of setting rows with every control kind, and the danger zone last.

### Controls

The inputs a person changes settings with. Each control fits one shape of choice.

#### When to use which

- **Toggle**: for a setting that is on or off and takes effect at once (quiet hours, the microphone).
- **Slider**: for a number in a range where the exact value matters less than the feel (size, volume).
- **Filter chips**: for narrowing a list to one of a few groups (all platforms, or one), with optional counts.
- **Segmented**: for one choice out of two to five named options that change a behaviour (energy: calm, lively, hype).
- **Text field**: for a value the person types: a folder, a name, a number, a time, or a page of text (multiline).
- **Select**: for one choice out of a list too long or too changeable for a segmented row (a monitor, a companion,
  a scene's behaviour).
- **Broadcast bar**: for the companion's voice on stream: talk to it, mute it, stop the line it is saying, and
  choose where its voice plays.

#### Rules

- Every control has a visible label; a toggle and a slider also show their current value in words. Under a settings
  row whose title already names it, a segmented control hides its own label (`hideLabel`), which stays its accessible
  name: one name on screen, never two.
- A control changes one setting; a set of related choices is one segmented control, not several toggles.
- A disabled control stays visible and readable, so the person knows the setting exists, and its `hint` says why
  it cannot be used now (the mic: "Start the persona before talking").
- A slider whose value is saved to a service saves when the person lets go (`onCommit`), never on every step.
- A choice the app does not know yet (the service has not answered) is a segmented row with nothing checked
  (`value={null}`), disabled, never a guessed default. A select shows the same as nothing picked.
- A text field whose value is saved to a service saves on `onCommit` (Enter, or leaving the box), never on every key;
  a refusal is its `error`, which replaces the hint.
- A path in a text field is shown the way the app shows every path (the Nakama folder or data, never the home
  folder); the field holds what the person typed.

#### Avoid

- A toggle that waits for a save button; toggles apply at once.
- A slider for a choice between named options; use segmented.
- Filter chips to change a setting; they only filter what is shown.
- A select for two or three named options; use segmented, where every choice is visible.
- A text field for something the person picks from a known list; use a select.

#### Pages

- **Toggle**: An on/off switch with its label and its state in words.
- **Slider**: A labelled range with its current value in words beside it.
- **Filter chips**: One filter chosen out of a few, each chip with an optional count.
- **Segmented**: One choice out of a few named options, shown as a row of buttons.
- **Text field**: A labelled box to type a value into, with a hint or an error under it.
- **Select**: One choice out of a list, shown as a labelled drop-down.
- **Broadcast bar**: The voice controls for a stream: talk, mute, stop, and where the voice plays.

### Stream

What happens on the live stream: chat lines and the events viewers cause. These are the companion's material, kept
apart from the app's own system notices.

#### When to use which

- **Chat line and route tag**: for one chat message and what the companion did with it (seen, working on a reply,
  posted to chat, spoken only, held for review, dropped and why, or hidden). The line carries the answer it got
  (`reply`), its advisory flags, and its own controls (`actions`: hide, moderate) under it.
- **Event row**: for one stream event (a follow, a sub, a raid, a cheer), who did it, and how soon the companion will
  react.
- **Scaled frame**: for a preview of an overlay page as OBS shows it, at the browser source's own size (a stage of
  any size, the chat box), scaled to the room the row has.

#### Rules

- Stream events never go to the action banner or the notification drawer; they have their own list.
- Every chat line shows where it went, so the streamer can see why the companion did or did not answer.
- An event kind the kit does not know still shows, with a general star icon, instead of disappearing.
- Test events are marked as tests.
- Posted and spoken are two routes: posted means Streamer.bot put the answer in chat; spoken means it was said only.
- An event row shows an urgency only when the app knows the reaction policy; it never guesses one.
- A no-movement zone (the face cam, and any zone drawn later) wears the no-entry mark: one look for every zone, and it
  never takes the pointer from what sits under it.
- An overlay's preview is laid out at the source's own pixels and only then scaled, so it wraps and places exactly as
  OBS does; a screen never scales one by hand.

#### Avoid

- Colouring a chat line by who wrote it; the route tag carries the meaning.
- Hiding dropped lines; show them with their reason.

#### Pages

- **Chat line and route tag**: One chat message with its platform and time, its answer and its controls, and a tag
  saying where it went.
- **Event row**: One stream event: what it was, who caused it, where, and how soon the companion reacts.
- **No-entry mark**: An X and a short plain label over an area of the picture the companion never moves into.
- **Scaled frame**: A live stream overlay page laid out at its own pixels and drawn smaller to fit a row.

### Companion

The companion itself: its picture, its presence (asleep or awake), the persona card that runs it, and the badge that
marks paid features.

#### When to use which

- **Companion art slot**: wherever the companion's picture appears; pass its id and a pose (portrait, hero, resting).
- **Companion presence**: where the companion shows whether it is with you, such as the foot of the side rail.
  It is asleep while it is not running and awake once it runs.
- **Persona card**: for one persona (a companion's personality and settings) with its state, its warm-up and its controls.
- **Pro badge**: next to a feature that needs the paid tier.
- **Book page**: for one page of the companion's Spellbook, read in the app: its words, and the command lines its
  brain may send, plain and copyable.

#### Rules

- The picture always comes from the art map by companion id; a component never bakes in an image.
- A companion with no picture yet gets a tinted placeholder with its name, never a broken image.
- A persona card has exactly one power control. It can be held (`powerDisabled`) while another persona's turn-on or
  turn-off is on its way, since turning one on turns the others off.
- A persona card's one line is a failure (`detailTone` error, read out as an alert) or a status (warning or muted,
  a warm-up or a seat holding things up). Delete shows only when the screen passes `onDelete`; the screen confirms.
- Presence is awake only while a persona is running on the daemon; stopped, starting, failed or the daemon away is
  asleep. Being on air plays no part. The screen works this out (`useCompanionPicture` in the app) and passes `awake`;
  the component never reads a connection.
- Asleep means not running, never "broken" or "error". Asleep is the resting pose; awake is the hero pose.
- Presence is not a status indicator for faults: a fault belongs to the status pill or the action banner.

#### Avoid

- Cropping the art; it is shown whole, so horns, ears and tails stay in frame.
- A Pro badge as decoration; it only marks a paid feature.
- Using the sleeping companion to say something failed; a stopped or failed persona is still just asleep.
- Rewording a book page's command line, or styling it as anything but plain text: it is the exact line, copied as it is.

#### Pages

- **Companion art slot**: The companion's own picture by id and pose, or a tinted placeholder when there is none yet.
- **Companion presence**: The companion asleep while it is not running, and awake once it runs.
- **Persona card**: One persona at a glance: its portrait, facts, warm-up, microphone, edit and power.
- **Pro badge**: A small "PRO" mark for a feature that needs the paid tier.
- **Book page**: One page of a book read in the app: its title, its paragraphs and bullets with names in mono, and its command lines, each with a Copy.

### Memory

What was saved, read back: a history of who said what and what happened, and the small controls that find and open
it. Everything shown is saved text, drawn as text.

#### When to use which

- **Timeline**: for saved lines in time order, each with when, who, its kind and its words, with a divider per day.
- **Search field**: for narrowing a long list by typing (a viewer by name); it filters, it never saves.
- **Text link**: for a sentence that takes the person to another screen of the app.
- **Dot map**: for how saved things link to each other, a dot each in its group's patch; a list says what they are.

#### Rules

- Every timeline entry shows its time, its kind in words and its words; the name shows whenever the line has one.
- A kind is told by its words and its icon; colour marks only a mention (the companion was named), never decoration.
- A test line and a hidden line carry their mark; a hidden line shows no words until the person asks to see them.
- A list that crosses streams names each entry's stream.
- A text link's address is the app's own, never one built from saved text. An `external` text link leaves the app
  (a new tab, no referrer) for a fixed address the app knows: a help page, a platform's own page.
- A dot map's hues are theme roles, one per group, and every dot is named for a screen reader; its words sit beside it.

#### Avoid

- Building markup or a link from a saved line's words or name.
- A table for a history; a timeline reads on a phone, a table does not.
- A search field that changes a setting.

#### Pages

- **Timeline**: Saved lines in order, each with when, who, its kind and its words, and a divider between days.
- **Search field**: A box that narrows a list as the person types, with its label as the hint.
- **Text link**: A link inside a sentence that moves to another screen of the app, or (`external`) out of it.
- **Dot map**: Saved things as dots in named patches, joined by solid or dashed lines, lit when pointed at.

### Mock screens

Whole screens built only from the kit and sample data, to show the components working together before the app
adopts them. They are references, not components.

#### When to use which

- **Overview**: to see the home screen: the connections, the companion and its helpers, and quick settings.
- **Personas**: to see how a persona is created, started and voiced.
- **Streamer**: to see the live desk: chat, events, readiness and the broadcast bar.

#### Rules

- A mock uses only kit components and the gallery's sample data; it never adds a one-off style.
- A mock frames its screen as the app does: one page, with the bell last in its header.
- If a mock needs something the kit lacks, the component is added to the kit first.

#### Avoid

- Treating a mock as finished app code; the app adopts the components, not the mock.

#### Pages

- **Overview**: The home screen: connections, the companion, its helpers and quick settings.
- **Personas**: The persona screen: creating, starting and voicing a persona.
- **Streamer**: The live desk: chat, stream events, readiness and the voice controls.

## Primitives that came from the app

Six primitives began as the app's own components. They were re-tokened here, and at adoption the app's originals were
deleted: the app imports these, and its check (`packages/ui/scripts/check-ui.mjs`) fails if a copy comes back. Each
file's first line names where it came from.

| Kit file | Came from | Changed on the way |
|---|---|---|
| `components/Btn.tsx` | `ui/src/components/Btn.tsx@8f73630` | Role tokens; `secondary` and `quiet` names (old names kept); `loading` |
| `components/icons.tsx` | `ui/src/components/icons.tsx@8f73630` | More icons; `size` from the icon scale; typed names |
| `components/StatusDot.tsx` | `ui/src/components/StatusDot.tsx@8f73630` | Takes every Tone besides the daemon's three states; no store import |
| `components/Segmented.tsx` | `ui/src/components/Segmented.tsx@8f73630` | Role tokens, `text-eyebrow` |
| `components/Collapsible.tsx` | `ui/src/components/Collapsible.tsx@8f73630` | Role tokens, `text-eyebrow` |
| `components/ProBadge.tsx` | `ui/src/components/ProBadge.tsx@8f73630` | Role tokens, `text-badge` |

## Adoption notes

The app (`packages/ui`) imports the kit as `@nakama/kit` and takes its tokens with one line in
`ui/src/styles/globals.css`. The kit still imports nothing from the app, the daemon or the contracts (a test pins it).
How the app is put together from the kit is `docs/ui/ARCHITECTURE.md`; how to change a screen, step by step, is
`docs/ui/CHANGE_WORKFLOW.md`.

Every component's props were shaped after the Nakama data it shows, so the app needs only a thin adapter between the
two: **daemon → `@nakama/contracts` type → adapter (`ui/src/adapters/`, pure functions) → kit component**. This table
is the map. A row with an entry under **In the app** is adopted; an empty one is still to come, and **Replaces** says
what it will take the place of. Whoever adopts a component fills its row.

| Kit component | Mirrors (Nakama type) | Field mapping where names differ | Replaces (ui) | In the app |
|---|---|---|---|---|
| `Btn`, `Icon`, `StatusDot`, `Segmented`, `Collapsible`, `ProBadge` | none (`StatusDot.state` takes `DaemonState`) | none | Their ui originals (above) | Imported directly, everywhere |
| `IconBtn` | none | none | Ad hoc icon buttons on the pages | Directly (Overview's cards, `shell/ThemeSwitch.tsx`) |
| `StatusPill` | none (`Tone`) | none | Inline status chips across pages | `adapters/power.ts` (`POWER_PILL`), `adapters/helpers.ts` |
| `ConnectionTile` (`LinkState`) | `DaemonHealth.sbState`, `ObsSceneSnapshot`, the ui's `DaemonState` | OBS: `state` `connected` → connected; the problem `unreachable` (OBS is not open) → unknown, worded "Not open"; any other problem → disconnected; nothing known until the daemon answers | Overview's connection strip | `adapters/links.ts` (`connectionTiles`) |
| `ActionBanner` | none | the first issue that needs the person, chosen once for the screen | Per-page warning boxes | `adapters/issues.ts` (`placeIssues`), placed by `shell/AppPage.tsx` |
| `NotificationBell`, `NotificationDrawer` (`Notice`) | none (system notices) | the app's current link issues, minus the one the banner shows; a current issue's time reads "Now" | None (the bell is new) | `adapters/issues.ts`, placed by `shell/AppPage.tsx` |
| `Card` | none | none | Panel wrappers on every page; Streamer's own folding wrapper | Directly, on every screen; with an `id` on Streamer (`pages/streamer/Streamer.tsx`, which holds the state so a closed card stops its reads), Memory (Streams, Viewers, the timeline, Notes, Notebook); `tone="attention"` on the Brain question notification (`components/BrainQuestionNotice.tsx`) |
| `CardColumns` (`columnsForWidth`) | none | the window's width → 1, 2 or 3 columns (`ui/src/hooks/useCardColumns.ts`) | Streamer's `DETAIL_GRID` (a grid of rows) | `pages/streamer/Streamer.tsx` |
| `SidePanel` | none | none | The Open CLI page's fixed lifecycle column | `components/LifecyclePanel.tsx` (its open state per viewer, `nakama.section.cli.lifecycle`) |
| `LocationChip` | `KnowledgeStatus` (`root`, `isDefault`) + `RecordStatus` | the root through `lib/displayPath.ts`; `isDefault` → "Default", else "Your folder"; the store's pill tone → the dot | Memory's "Saved on this computer" card | `adapters/memoryTimeline.ts` (`saveLocation`), placed in the header by `pages/memory/MemoryPage.tsx` |
| `personaFlow` | every `BrainLoadSeat.step` of the persona + the voice signal | all CLIs briefed → Booting done; all checked in → Loading done; the voice heard → Ready | the per-CLI rows on the persona card | `PersonaCard` (the seats still come through `adapters/personas.ts`) |
| `ListRow` | `CliInfo` for a helper; `SeatStep` for a seat's state | a CLI's `running` → ok, `spawning` → loading, `idle` and `stopped` → idle, `error` → error; a seat's `starting` → loading, `briefed` → info, `ready` → ok, `silent` → warning | Overview's CLI rows | `adapters/helpers.ts` (`helperRow`: its Start, and Open CLI to the persona's CLI page) |
| `Toggle` | none (the mic is `voice/talkState` `micOn`) | none | Checkboxes used as switches; the card mic (slice B) | Directly (Overview's quiet hours); the persona card's mic through `adapters/personas.ts` (`personaMic`: the one talk mic, on the conversation persona's card, its `hint` saying why it waits) |
| `Slider` | `CompanionPreferences.size` | the size as a percentage; saved on `onCommit` | Size and volume inputs | Directly (Overview's size) |
| `FilterChips` | `ChatPlatform` | chip id = platform, plus `all` | The Streamer chat filter | `adapters/streamer.ts` (`platformChips`, with counts) |
| `ChatLine` (`ChatRoute`) | `ChatEvent` + the `reply.*` events by `chatId` | `displayName`, `platform`, `message`, `ts` as named; route: `reply.working` or `reply.draft` → working, `reply.sent` → posted, skip `voice_only` → spoken, skip `held_for_review` → held, other skip or `reply.failed` → dropped (`reason`), a `chat.hidden` mark → hidden, none → seen; the most final reply of any persona wins | `ChatMessageRow`, `ReplyBubble` (slice D's route chip) | `adapters/chatRoute.ts` (`chatRoute`, `chatLineProps`): Streamer's Chat card, Overview's Streamer card, and the chat CLI's Chat tab (`pages/streamer/RecentChat.tsx`) |
| `EventRow` | `AlertEvent` | `kind`, `user`, `platform`, `test` as named; `detail` from `params`; `time` from `ts`; urgency is the reaction policy, left out while the app does not know it | The Streamer events list | `adapters/streamer.ts` (`eventRow`) |
| `ReadinessChecklist` | none | items from the daemon link, `SbConnectionEvent`, the persona count | Streamer's readiness block | |
| `FactList` | none (the read facts: `PlatformsView`, the health, `SpeciesSnapshot`, the OBS check) | label and value; a failed or stale read is "unknown" | Streamer's "At a glance" tiles (`dl` in `streamer.css`) | `adapters/streamer.ts` (`glanceFacts`) |
| `StepProgress` / `spoolUpSteps` | `SeatStep[]` per seat, plus slice A's voice signal (`off`, `waiting`, `spoke`, and `unheard`: every seat in and the voice never spoke, so Ready says the voice has not spoken yet) | none | `pages/brainLoad/SpoolPanel` (slice A) | On each persona card, through `adapters/personas.ts` (`personaCardView`: the on persona's `seats` and `voice` from `GET /api/brain/load`) |
| `SeatSpoolUp` / `seatSteps` (`SpoolSeat`) | one `BrainLoadSeat.step` per CLI role (Brain, Chat, Data Scientist; brain topology S3), the label from `AGENT_ROLE_LABEL`, and the voice signal for the Brain (`waitsForVoice`) | seat id → `CliRoleId` (`ui/src/lib/cliRoles.ts`) | the one aggregate step row on each card | Overview's Helpers card (the persona card shows `personaFlow`, one flow) |
| `CompanionArt` | `SpeciesInfo.id` | id = companion folder id (`SpeciesSnapshot.chosen`) | Hard-coded portraits and thumbs | Directly (Overview's companion card) |
| `CompanionPresence` / `PRESENCE_POSE` | `PersonaRuntimeState` (any persona `running`) and `SpeciesSnapshot.chosen` | `awake` = a persona is running; the pose from `PRESENCE_POSE` | The sidebar's foot and the Overview's companion card | `hooks/useCompanionPicture.ts` (the one rule), read by `shell/AppNav.tsx` and `pages/overview/CompanionCard.tsx` |
| `PowerControl` (`RuntimeState`) | `PersonaRuntimeState` | none; starting is shown while the screen's own turn-on is on its way | The On toggle and Start button pair | `adapters/power.ts` (`powerState`, `pressTurnsOn`); held with `disabled` on Personas while another turn-on is on its way |
| `PersonaCard` (`PersonaFacts`) | `PersonaConfig` (`id`, `displayName`, `cli.command`, `cooldowns.perPersonaSeconds`, `filters.respondToMentions`) + `PersonaRuntimeState` | `cli.command` is the brain's label (`personaCliLabel`), not the legacy command; `displayName` falls back to `name`; `pid` and the warm-up from the runtime and warm-up stores | `components/PersonaCard.tsx` (deleted) | `adapters/personas.ts` (`personaCardView`, `personaCliLabel`, `warmupLine`, `personaMic`), placed by `pages/personas/PersonaTile.tsx` |
| `BroadcastBar` | `VoiceMode`, `VoiceOutput` | none | Streamer's voice controls and the voice-output picker | |
| `NavRail` | the ui's `NAV` (`lib/nav.ts`) | item id = its route | `Layout.tsx`'s nav | `shell/AppNav.tsx` |
| `Page`, `PageHeader` | none | none | Each page's padding and heading | `shell/AppPage.tsx` (every screen is one) |
| `EmptyState` | none | none | Empty boxes | Directly (Overview's cards) |
| `Timeline`, `TimelineDay`, `TimelineEntry` | `RecordLine` (`@nakama/contracts/memory`) | `ts` → `time`, `dateTime` and the day; `who`, `text` as named; `kind` → its words (`KIND_LABEL`), icon and tone; `test`, `hidden` → `marks`; `sessionStartedAt` → `stream` on a viewer's lines | `pages/memory` `LinesTable` | `adapters/memoryTimeline.ts` (`timelineItems`), `pages/memory` |
| `SearchField` | none | none | The viewer search `<input>` | Directly (`pages/memory` Viewers) |
| `DotMap` | the ui's memory graph (`pages/memories/mapLayout.ts`) | a node's place and domain = a dot | `MemoryMap`'s `<svg>` | Directly (`pages/memories/MemoryMap.tsx`) |
| `DataTable` | the ui's `LoadRunDetails` (`pages/settings/panels/loadTimes.ts`) | a step's fields = its cells | `LoadTimesPanel`'s `<table>` | Directly (`pages/settings/panels/LoadTimesPanel.tsx`) |
| `TabBar` | the ui's `SETTINGS_TABS` (`pages/settings/tabs.ts`) | item id = the tab's id, href = its route | `SettingsLayout`'s `NavLink` row | `shell/RouteTabs.tsx` (Settings) |
| `ScaledFrame` (`FramePage`) | `useStageLink().stage` (the saved stage, `Pixels`); the chat source's 560 × 420 | `width`, `height` as named | `OverlayFrame`'s fixed 1280 × 720 frame classes | `pages/streamer/overlays/OverlayFrame.tsx` (the Overlays area's previews) |
| `Tabs` | the ui's `PERSONA_TABS` (`lib/personaSections.ts`), `STUDIO_TABS` (`lib/companionStudio.ts`) | item id = the tab's id; `title` = its tooltip | `components/PersonaTabBar.tsx` (deleted), Studio's raw tab row | Directly (`pages/PersonaEditor.tsx`, `pages/companions/StudioTabs.tsx`) |
| `TextField` | none (a string the screen holds) | `onCommit` = the save | The raw `<input>`s and `<textarea>` of Settings, Memories and Notebook | Directly (`pages/settings`, `pages/memories`, `pages/notebook`) |
| `Select` | a closed list (`OBS_SCENE_BEHAVIOURS`, the monitors, the species, `MEMORY_CATEGORIES`) | choice id = the value saved | The raw `<select>`s of Settings and Memories | Directly (`pages/settings`, `pages/memories`) |
| `BookPage` (`bookLines`) | `SpellbookPage` (`@nakama/contracts/spellbook`) | `title`, `text` as named; `commands` = `agentLines(page)`; `onCopy` writes the line to the clipboard | None (the Spellbook view is new) | `adapters/spellbook.ts` (`spellbookView`), placed by `pages/companions/tabs/SpellbookTab.tsx` |
| `TextLink` | none | none | `MemoryLink`'s styled `<Link>`; the app's raw `<a>` to outside pages | Directly (`pages/memory/MemoryLink.tsx`); `external` through `components/ExternalLink.tsx` (the desktop opener) and the platform moderation links |

**The terminal palette.** A CLI drawn in the app (xterm) takes colour values, not variables, so its palette is
`TERMINAL_THEME` (`src/theme/terminal.ts`), dark in every theme, its ground and status hues pinned to the dark theme by a
test. The app's `components/Terminal.tsx` reads it; no screen writes a terminal colour of its own.

**Themes in the app.** The app applies a theme by setting `data-theme` on `<html>` (`ui/src/lib/theme.ts`, the choice
kept per viewer; dark when nothing is chosen). A new theme here needs one more entry in that file's list.
