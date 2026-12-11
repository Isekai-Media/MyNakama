# Changing Nakama's UI: the workflow

Every UI change, from one new button to a whole screen rebuilt, takes the same five steps, in this order:

1. **Find it in the kit.**
2. **Change or add it in the kit.**
3. **Prove it in the kit.**
4. **Promote it to the screen.**
5. **Prove the screen.**

Each step below has its commands and its pass condition. Do not start a step until the one before it passes.
Read [ARCHITECTURE.md](./ARCHITECTURE.md) once first: it says which layer owns what.

All commands run from the repo root. Run `pnpm install` first if `node_modules` is missing or stale.

## Before you start: write down what the screen does

List every feature of the screen you are changing: each thing it shows, each thing a person can press, each state
(nothing yet, loading, failed, the daemon away). Read the screen's file and its tests to make the list. Every item
must still work when you finish. This list is also what you check the pictures against in step 5.

## Step 1. Find it in the kit

For each item on your list, find the kit component that shows it.

- Read `packages/kit/SPEC.md`, section **Gallery groups**: one line per component says what it is for, and each
  group says when to use which.
- Look at it: `pnpm --filter @nakama/kit gallery` (http://127.0.0.1:6106; set `NAKAMA_KIT_PORT` if that port is in
  use). The mock screens at the bottom show whole screens.
- Read the component's file in `packages/kit/src/components/` for its props.
- Read SPEC.md's **Adoption notes** table for the Nakama data the component was shaped for.

**Pass:** every item on your list has a kit component beside it, or is marked "missing" or "needs a change". If
nothing is marked, skip to step 4.

How to tell that something is missing: you are about to write a fill, a border, a radius, a colour, a text size, a
`<button>` or an `<input>` in a screen. That is always a kit component, never a line in a screen.

## Step 2. Change or add it in the kit

Follow `packages/kit/README.md`, **Add a component**. In short:

- Prefer a new prop on an existing component to a new component. One component per kind of thing.
- Tokens only: colour roles, the type scale, the spacing and radius scales. No colour value, no px.
- Data in through props, events out through callbacks. No app state, no call.
- Export it from `packages/kit/src/index.ts`.
- Give it a gallery page (or a new state on its page) in `packages/kit/gallery/registry.tsx`.
- In SPEC.md: its purpose line under its group, any rule it brings, and its row in Adoption notes.
- If a mock screen shows the same thing by hand, switch the mock to the component.

**Pass:** the component shows in the gallery in every state it has, in each theme.

## Step 3. Prove it in the kit

```sh
pnpm --filter @nakama/kit typecheck
pnpm --filter @nakama/kit test
```

**Pass:** the typecheck prints no error, and the test run ends with every file and every test passed. The suite fails
by itself when a component is not exported, has no gallery page, has no purpose line in SPEC.md, names a colour, or
imports something from outside the kit. Add a test in `packages/kit/test/components.test.tsx` for any behaviour
you added (a callback that fires, a state that changes what is shown).

## Step 4. Promote it to the screen

1. **Adapters first.** For each piece of daemon data the screen shows, write (or reuse) a pure function in
   `packages/ui/src/adapters/` that turns it into the kit component's props: the words, the tone, the order, what is
   disabled. Write its test beside it. An adapter imports no React, no store and no hook, and makes no call.

   If the screen needs something the daemon does not send yet, the daemon's answer changes first, and its shape
   lives in `@nakama/contracts` (`packages/contracts/src/<area>.ts`): the daemon route returns that type, the ui's
   `api/` client imports it (a ui copy of a daemon shape is deleted, not kept beside it), and the adapter reads it.
   Write the daemon's test red first, then the client's parse, then the adapter. A new field is optional on read
   (an older daemon does not send it) and the client says what its absence means.
2. **Build the screen as one `AppPage`** (`packages/ui/src/shell/AppPage.tsx`). Pass its title, subtitle, and its
   own issues; never place a banner, a bell or a page header yourself.
3. **One block per file** under `packages/ui/src/pages/<screen>/` when a block is more than a few lines. A block
   reads its state, calls its adapter, returns kit components.
4. **Keep the behaviour.** Move logic, do not rewrite it: the same calls to the daemon, the same store, the same
   handlers. If a test imports something from the old screen file, keep that export working.
5. **Check the screen's files as you go** (an exempt file is checked this way while you move it):

   ```sh
   node packages/ui/scripts/check-ui.mjs --screen packages/ui/src/pages/<Screen>.tsx packages/ui/src/pages/<screen>
   ```

6. **Take the screen off the exemptions.** `check-ui` reads every file in `packages/ui/src`; a screen still being
   moved sits on `EXEMPT` in `packages/ui/scripts/check-ui.mjs`. Once its files pass, take them off (the check fails
   until you do). A new screen is never listed: it passes from its first line.
7. **Fill in the kit's map.** In SPEC.md's Adoption notes, fill **In the app** for each component you adopted.
8. **Delete what the screen no longer uses:** an old component nothing imports now, with its test only if the
   behaviour it tested is gone or tested elsewhere. Never delete a test to make a run pass. If the behaviour moved,
   move the test with it and keep its assertions.

What `check-ui` reports, and what to do instead:

| It reports | Do this |
|---|---|
| styling on a screen (`bg-*`, `border*`, `rounded*`, `shadow*`, `ring*`) | Use the kit component that has that look (`Card`, `ListRow`, `StatusPill`...). None fits: step 2 |
| a hardcoded colour (`text-zinc-500`, `bg-nakama-panel`, `#8b5cf6`, `rgb(`) | The same. Colours live only in the kit's themes |
| a raw text size or colour (`text-sm`, `text-white`) | A type role and an ink role: `text-body text-ink`, `text-caption text-ink-muted` |
| a raw font weight (`font-semibold`) | The type role carries the weight. `font-medium` and `font-mono` are allowed |
| an arbitrary value (`w-[220px]`) | A step from the spacing or size scale |
| an inline style (`style={`) | The scales; or the kit component needs a prop (step 2) |
| a raw `<button>`, `<input>`, `<select>`, `<textarea>`, `<a>`, `<img>`, `<svg>`, `<table>`, `<h1>` | `Btn`, `IconBtn`, `Toggle`, `Slider`, `Segmented`, `TextField`, `Select`, `SearchField`, `DataTable`, `DotMap`, `CompanionArt`, `Icon`, the page title through `AppPage`; an in-app link is `shell/AppLink.tsx`, route tabs are `shell/RouteTabs.tsx`. No kit component for it: step 2 |
| a path on screen as it is (`{dataDir}`, `{view.root}`) | Say it through `lib/displayPath.ts` (`displayPath`, or a `show…` helper built on it) |
| a screen placing its own frame (`Page`, `PageHeader`, `ActionBanner`, `NotificationBell`, `NavRail`) | Pass `title`, `status`, `lead` and `issues` to `AppPage` |
| an adapter importing React, a store, a hook or a component, or making a call | Read the value in the screen and pass it to the adapter as an argument |

**Pass:** `node packages/ui/scripts/check-ui.mjs` prints `check-ui: pass` and exits 0 with the screen on the list.

## Step 5. Prove the screen

Run these in order. Each must pass.

```sh
# 1. The rules
node packages/ui/scripts/check-ui.mjs

# 2. Types, all four packages
pnpm --filter @nakama/contracts typecheck
pnpm --filter @nakama/daemon typecheck
pnpm --filter @nakama/kit typecheck
pnpm --filter @nakama/ui typecheck

# 3. Tests: the kit, then the ui files for what you touched (never the whole ui suite: it is large and slow)
pnpm --filter @nakama/kit test
pnpm --filter @nakama/ui exec vitest run src/adapters src/shell src/lib <the screen's test files and folders>

# 4. The build (it runs check-ui first)
pnpm --filter @nakama/ui build

# 5. The screen in a browser, with no daemon
pnpm --filter @nakama/ui exec vite build --outDir <a temp folder>/dist
node scripts/film/capture/capture.mjs --dist <a temp folder>/dist \
  --scenario packages/ui/scripts/scenarios/<screen>.mjs --out <a temp folder>/shots
```

To find the test files for step 3, search `packages/ui/src` for tests that import the files you changed, and
include any test that names the nav, the layout or a component you deleted. A test of a component you replaced is
ported, not dropped: the behaviour it pinned moves to the adapter's tests (what the component worked out) or the
screen's tests (what the screen holds), with the same expectations.

**The scenario file** (`packages/ui/scripts/scenarios/<screen>.mjs`) is the daemon's answers as plain data. Copy
`scenarios/overview.mjs`, keep its `base` (the frame asks the same questions on every screen), and write at least
three scenarios:

- **empty or first run:** the daemon is up, nothing is set up yet;
- **in use:** real-looking data in every block;
- **daemon away:** `GET /api/health` answers 503.

When a feature is a sequence the daemon reports (a spool-up, a mic), add one scenario per step a person can see.

Give each scenario `expect.kit`: how many of each kit component the screen must show in that state, by its
`data-kit` name (`card: 5`, `'action-banner': 1`, `'power-control': 0`). A wrong count fails the run. If the screen
has a state reached only by pressing something, add `steps(page)` to the scenario and press it there.

`capture.mjs` takes a full-page picture at 1920x1080 and 390x844 in the dark theme (`--sizes`, `--themes dark,light`
to change) and prints one line of measurements per picture. It serves on 127.0.0.1 on a free port and stops by
itself; it never talks to a running Nakama. Its browser has a fake microphone, so a `steps(page)` can turn a mic on.

**Playwright is yours to supply.** It is never a project dependency (no line in any `package.json`, nothing in the
lockfile), so a fresh clone does not have it. `capture.mjs` looks for it in this order: `PLAYWRIGHT_PATH`, a copy beside
the Playwright CLI in your Node's install folder, then a plain `playwright` that resolves. If you have none, install
it in a folder of your own outside this repo (`npm install playwright`, then `npx playwright install chromium`), and
either set `PLAYWRIGHT_PATH` to that folder's `node_modules/playwright` or add that `node_modules` folder to
`NODE_PATH`. (A global `npm install -g` is not enough on its own: Node does not resolve global packages.) With none
found, `capture.mjs` exits 2 with this same instruction.

**Pass:**

- `check-ui: pass`;
- no typecheck error in any of the four packages;
- every test file and test passed;
- the build ends without an error;
- `capture: pass`, which means for every picture: no script error, nothing wider than the window, no picture that
  failed to load, the asked theme, and the expected counts;
- **then open the pictures** and check them against your feature list: every item is there, in every state, at both
  sizes; nothing is cut off; one banner at most; no notice appears twice.

The last point is the only one a script cannot do for you. Do not skip it.

## Mistakes the first promotion made, so you do not repeat them

- **Moving a file with git stages it.** If your rules forbid staging, move files with a plain move.
- **A moved test keeps its old imports.** After moving a test into the kit, import the component by its file path
  (`../src/components/X.tsx`), never `@nakama/kit`: the kit imports nothing by package name.
- **Changing a shared list changes its tests.** Adding a field to the nav list broke a test in another screen's
  folder that compared the whole item. Search for every test that reads a thing before you change its shape.
- **A setting must not save on every pixel.** A slider's `onChange` fires while dragging. Save on `onCommit`.
- **A file other tests import must keep its exports.** Logic moved out of a screen file was re-exported from it so
  the existing tests still read it from the same place.
- **Words in an adapter are not code.** A check that looked for the word `WebSocket` flagged a sentence shown to
  the person. Checks must look for uses, and messages may say anything.
- **Limiting vitest's workers** needs both ends: `--minWorkers=1 --maxWorkers=4`. One alone fails with a confusing
  "no tests" result.
- **"Nothing here" is not the same as "not known yet".** With the daemon away, one card said "No persona yet" and
  offered to create one, when it could not know. Every count passed; only the picture showed it. A block that
  reads the daemon needs a waiting state, and the daemon-away scenario counts its `empty-state`s.
- **An issue whose fix is on the same screen** (read something again) has `fix.run` instead of `fix.to`; AppPage
  calls it from the banner or the bell (Personas' "Try again" for the Settings brain).
- **A row with two of its own actions** (a helper's Start and Open CLI) passes both as `action`; the row spaces them.
- **At phone width, long text in a row is cut** with its full text in a tooltip. If the text must be readable in
  full, give the row `wrap`.

- **A block another surface shares is not yours to restyle.** Streamer's alert list was also the chat desk's
  (`chatWindow/Dashboard.tsx`), styled by the desk's CSS. Before you swap a block, search who else imports it. If
  another surface uses it, move the old block next to that surface unchanged (with its test) and give your screen the
  kit version. The same goes for a shared control (`TalkControl`, used by the desk's voice row): move it out of the
  screen's folder rather than restyle the desk.
- **A shared non-kit component may sit inside a screen** for now only if it is on `EXEMPT` with its reason:
  `check-ui` checks every file. List each one in your process log; each is later work, not a reason to rebuild
  another territory's component.
- **A kit component is called as a plain function in the kit's tests**, so it holds no hook (`useId`, `useState`).
  A label names its box by wrapping it; a draft the service corrects is `TextField`'s `defaultValue` with the box
  handed back on commit. State lives in the screen.
- **A test that walks a screen's elements must call function components** to see what the kit draws (the walker in
  `StreamerTab.test.tsx` and `SecurityPanel.test.tsx`). A test pinning a raw `'button'` or `'select'` type now finds
  the kit's, with its `onChange` taking the value, not an event.
- **A server render reads a store's initial state.** `useStore.setState` before `renderToStaticMarkup` does nothing;
  to render a state in a test, mock the hook (`vi.mock` with the real module spread and the one value replaced).
- **A scenario's counts are a claim too.** When `expect.kit` fails, decide which is wrong, the page or the count,
  by opening the picture; do not just copy the measured number in.

## Done means

- [ ] Every item on the feature list still works, and you saw it in the pictures.
- [ ] Nothing new in a screen that has a look of its own; anything missing went into the kit first, with its
      gallery page and SPEC.md lines.
- [ ] The screen's files pass `check-ui` and are off `EXEMPT`, and SPEC.md's Adoption notes are filled in for what you adopted.
- [ ] All of step 5 passed, and you can quote the counts (test files, tests, pictures).
- [ ] No test was deleted to make a run pass.
