# App and desktop shell

## What it does
This pillar is the app around the companion:
- the desktop window, the tray and the installer;
- the first run;
- Settings, the Personas and Companion Studio pages, and Memory;
- "Connect an agent".

It also holds the local server every other pillar runs inside.

## Main parts and how they talk
Three processes, all on the user's PC:
- **The shell** (`src-tauri/`, Tauri 2, Rust). It owns the windows, the tray, the splash, "Start with Windows" and
  the chat widget.
  - It starts the bundled daemon and owns its lifetime (`sidecar.rs`, `daemon_ownership.rs`, `process_job.rs`).
  - It feeds the desktop presenter the displays, the cursor and the kind of app in front (`desktop_feed.rs`,
    `foreground_kind.rs`), never a window title.
  - It signs the window's calls (`panel_token.rs`, `moderation_signer.rs`).
- **The daemon** (`packages/daemon`, Node and Fastify on `127.0.0.1:3737`). It owns personas, settings, the brain,
  memory, voice and the stream, with REST under `/api`, events on `/ws` and the companion on `/avatar`
  (`server/http.ts`, `server/routes/`).
  - Only the app's own window may call the routes that speak, hear, command or change settings. The window carries
    a token derived from the launch secret (`server/panelProof.ts`). A dev daemon with no secret says so.
  - Its data folder is `~/.nakama`, or `NAKAMA_DATA_DIR`.
- **The panel** (`packages/ui`, React and Vite, on `:1421` in development). It holds every screen and the overlay
  pages.
  - Every screen is built from the component kit (`packages/kit`) and nothing else, and
    `packages/ui/scripts/check-ui.mjs` fails the build when a screen breaks that rule.

**Profiles.** The first run asks whether the user streams. The **desktop** and **streamer** profiles decide which
daemon modules run (`settings/profileModules.ts`). The installer ships the same files for both.

**The first run** (`packages/ui/src/onboarding/`, `daemon/src/onboarding/`) walks these steps (`FIRST_RUN_STEPS`):
intro, name, streamer, streamer setup, brain, voice, companion, persona, meet. The desktop window stays hidden until
it is done.

**Connect an agent** (`daemon/src/plugins/door/`). An outside coding agent asks to connect and gets a four-digit
code. The user compares the code in Nakama's window and accepts or refuses. An accepted agent reaches Nakama
through an MCP endpoint (`POST /plugin/mcp`) under its own grant. Grants are stored only as a hash, re-checked on
every call, and can be removed from the app.

**The installer** (`scripts/build/build-installer.mjs`, `src-tauri/nsis/`) builds a per-user NSIS setup with no admin
prompt. Uninstalling keeps the user's data unless they tick the box. See
[BUILD_INSTRUCTIONS.md](../../BUILD_INSTRUCTIONS.md).

## Where the code lives
`src-tauri/src/`; `packages/ui/src/{shell,pages,onboarding,presenter}/`; `packages/kit/`;
`packages/daemon/src/{server,settings,onboarding,plugins,diagnostics}/`, `index.ts` (the composition root) and
`lifecycle.ts`; `packages/contracts/src/{settings,onboarding,plugin,modules}.ts`; `scripts/`.

## How it is tested
- **Vitest suites** in each package: `pnpm test`, or `pnpm --filter <package> test`.
- **Rust tests** in `src-tauri` (`cargo test`). `installer_tests.rs` pins the installer's settings, including that no
  developer path ships.
- **UI rules:** `node packages/ui/scripts/check-ui.mjs`.
- **The first run:** `scripts/film/first-run-walk/` walks it headless on scratch data.
- **The bundle:** `scripts/build/bundle-smoke.mjs` smoke-tests the bundled daemon.

## Deeper docs
- [../ui/ARCHITECTURE.md](../ui/ARCHITECTURE.md) and [../ui/CHANGE_WORKFLOW.md](../ui/CHANGE_WORKFLOW.md): the UI
  layers and the recipe for any screen change.
- [../../packages/kit/SPEC.md](../../packages/kit/SPEC.md): the design standard.
- [../INSTALL.md](../INSTALL.md): installing, as a user.
- [../engine/SETUP.md](../engine/SETUP.md): running from source on a fresh PC.
- [../../BUILD_INSTRUCTIONS.md](../../BUILD_INSTRUCTIONS.md): how it is built and packaged.

## Keep this page true
A change to how this pillar works updates this page in the same branch.
