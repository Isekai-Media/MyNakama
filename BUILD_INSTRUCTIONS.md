# Nakama — build notes for contributors

How Nakama is put together, the two mechanisms that are easy to break, and the release
checklist. To clone, build and run it: [CONTRIBUTING.md § Build from source](./CONTRIBUTING.md#build-from-source). A layer map: [ARCHITECTURE.md](./ARCHITECTURE.md). Setup notes: [`docs/engine/SETUP.md`](./docs/engine/SETUP.md). One page per pillar (brain,
memory, chat and stream, voice, engine, animation, world, app): [`docs/README.md`](./docs/README.md).
(The original v0.1 build spec this file replaced is in git history.)

## What Nakama is

A desktop companion: a character that lives on the user's desktop, talks with them by
voice or text, and remembers them. Its mind is the AI CLI the user already has and is signed in to
(Claude Code, Codex or Grok); Nakama brings no AI of its own. A streamer can also turn on **streamer
mode**: the companion reads the stream's chat, answers through the streamer's own bot account, reacts
to alerts and appears in OBS. It is **not a view bot**: it never simulates viewers or evades platform
ToS.

## Shape

- **`packages/daemon`** — Node + Fastify on `127.0.0.1:3737` (REST under `/api`, `/ws` events,
  `/api/pty/:id`, `/avatar`); owns personas, the CLI roles, memory, chat, voice and settings. Data dir
  `~/.nakama` (`NAKAMA_DATA_DIR`).
- **`packages/ui`** — React + Vite panel on `127.0.0.1:1421` in dev; the companion renderer
  (three.js) and the OBS overlay pages. Every screen is built from **`packages/kit`**, the component kit.
- **`packages/contracts`** — the typed shapes the daemon, the panel and the shell share.
- **`src-tauri`** — the Tauri desktop shell; the installer (NSIS, and the MSI) bundles the daemon
  (`scripts/build/bundle-daemon.mjs`). See § The Windows installer.
- **Building it:** one command, `pnpm build:release`, from the repo root. CONTRIBUTING.md § Build from source says what it needs
  and where the exe lands.
- **Each CLI role runs the way its provider allows** (`packages/daemon/src/cli/providers/roleTransport.ts`):
  Claude and Codex hold the conversation role as one long session; Claude's other roles run in a PTY
  (`node-pty`, loaded from its N-API prebuilds, no compiler); Codex's other roles and every Grok role run
  one process per turn. See [`docs/brain/README.md`](./docs/brain/README.md).
- **Subscription-only inference:** the user's own signed-in CLI, always. Never an agent SDK or a
  metered API key from the daemon.

## The Windows installer

The installer for a first-time user is **NSIS**, built by Tauri's own bundler (no other installer
tool). `pnpm build:installer` writes `<target>/release/bundle/nsis/Nakama_<version>_x64-setup.exe`: it empties
the daemon payload, runs `tauri build --bundles nsis`, and exits 1 if the payload does not match this commit
file for file (`scripts/build/build-installer.mjs`).
On the first NSIS build, Tauri fetches its pinned NSIS 3.11 and `nsis_tauri_utils` 0.5.3 into its
own tools cache (`%LOCALAPPDATA%\tauri\NSIS`), as it did WiX 3.14 for the MSI. The MSI target
stays for the offline build (`build:desktop:offline`).

**Why NSIS, not the MSI:** the user installs it, not an administrator, and it has to leave their
memories behind on uninstall unless they say otherwise. Tauri's NSIS installer does both natively.
`installMode: "currentUser"` installs to `%LOCALAPPDATA%\Nakama` with no admin prompt, and its
uninstaller has one checkbox page. An MSI uninstall started from Settings → Apps runs without its
dialogs, so a "delete my memories too" choice could never be shown there.

**What a user gets** (`src-tauri/tauri.conf.json > bundle > windows > nsis`):
- **One click:** a per-user install (no admin prompt), a Start menu entry, an optional desktop
  shortcut (a checkbox on the last page) and "Run Nakama" ticked on the last page. The WebView2
  runtime comes through the silent bootstrapper if the PC lacks it (Windows 11 has it).
- **The daemon:** shipped as today, as the app's own payload (`resources/daemon/`: `node.exe`, the
  daemon, its production `node_modules`, the asset library `library/`, the seed personas). It needs no
  Node, Rust or compiler on the user's PC.
- **The first launch:** with no data folder yet, the shell starts the bundled daemon with
  `%USERPROFILE%\.nakama` (or `NAKAMA_DATA_DIR`). The daemon creates the folder. With no profile
  chosen, the onboarding gate opens the whisper logo and the first run.
- **One payload for both profiles:** the installer ships the same files for a streamer and a desktop
  user, and nothing is downloaded per profile. Streamer-only parts are code the module registry
  starts only on the streamer profile (`settings/profileModules.ts`: the Streamer.bot client, the
  chat watcher, alerts, the OBS overlay source). A desktop profile never opens a Streamer.bot socket.
  Nakama never starts Streamer.bot or OBS themselves on any profile; they are the streamer's own apps.

**What the uninstaller removes, and what stays:**

| | Removed | Stays |
|---|---|---|
| Always | `%LOCALAPPDATA%\Nakama` (the app, the bundled daemon and Node, the asset library), the Start menu and desktop shortcuts, the Add/Remove Programs entry | `%USERPROFILE%\.nakama` (memories, the first meeting, personas, settings, logs) |
| Only when "Also delete my companion's memories" is ticked (unticked by default; never during an update; never in a silent `/S` uninstall) | also `%USERPROFILE%\.nakama` (or `NAKAMA_DATA_DIR`), and the window's WebView2 data (`%APPDATA%\app.nakama.desktop`, `%LOCALAPPDATA%\app.nakama.desktop`) | nothing of Nakama's |

The hook is `src-tauri/nsis/hooks.nsh` (`NSIS_HOOK_POSTUNINSTALL`). The checkbox wording is
`src-tauri/nsis/English.nsh`, a full copy of Tauri 2.11's English strings with that one line
reworded: a custom language file replaces Tauri's own whole. `src-tauri/src/installer_tests.rs`
pins all of it, including that no path from a developer's machine ships.

**Signing: the installer is unsigned today.** There is no code-signing certificate on the build
machine. So:
- **What a user sees on first run:** Windows SmartScreen's blue "Windows protected your PC" window.
  They click **More info**, then **Run anyway**. Write this next to the download link:
  "Windows may say it protected your PC: click More info, then Run anyway." Browsers may also mark
  the download as uncommon; the user chooses Keep.
- **What signing needs later:**
  1. A code-signing certificate from a trusted CA, issued to the publisher. An EV certificate, or one
     with established reputation, clears SmartScreen at once. A standard OV certificate clears it as
     downloads build reputation. Either lives on a hardware token or a cloud signing service.
  2. Its thumbprint and a timestamp server in `bundle > windows > certificateThumbprint` /
     `timestampUrl`, or a `signCommand` for a cloud signer. Tauri then signs the app, the bundled
     binaries and the installer in the same `tauri build`.
  3. Never commit the certificate or its password.

**Proving an installer** (never over a real install or a real `~/.nakama`): use a scratch Windows
user account or a spare PC, where `%USERPROFILE%\.nakama` is that scratch user's.
1. Run the setup: it installs without an admin prompt, has a Start menu entry, and opens on the
   whisper logo and the first run.
2. Choose desktop: no Streamer.bot connection is attempted.
3. Uninstall from Settings → Apps with the box unticked: `%LOCALAPPDATA%\Nakama` and the shortcuts
   are gone, and `.nakama` stays.
4. Reinstall: the companion still remembers.
5. Uninstall with the box ticked: `.nakama` is gone too.

## §6 — The PTY paste-detection trick (load-bearing)

**Do NOT skip this section.** It applies to every role that runs in a PTY (today, Claude's terminal
roles). Getting it wrong makes the loop appear to work in dev but fail in real chat.

### The problem

Claude CLI's TUI (and many TUIs built on Ink / blessed / textual) distinguishes "pasted text" from
"typed text" by how the bytes arrive:

- One `read()` returning `"hello world\r"` → treated as **paste** → `\r` becomes a literal newline,
  NOT a submit.
- Two separate `read()`s — one with `"hello world"`, one with `"\r"` — the second is treated as a real
  **Enter keystroke** → submit.

The kernel coalesces multiple `write()`s into one consumer-side `read()` if they happen close together
in time. Windows ConPTY also splits a long write into 1024-byte reads, and the CLI may keep only the
last of them as an unbracketed paste.

### The fix

`packages/daemon/src/cli/pty/inject.ts` (`injectPrompt`):

1. The body is written as one **bracketed paste**, so every 1024-byte read belongs to one paste
   (`inject.ts:111`).
2. Then a short delay: 80 ms on Windows ConPTY, 30 ms on macOS and Linux (`inject.ts:64`, `:112`).
3. Then Enter, as its own write (`inject.ts:117`).

Before the first message it waits until the CLI is reading input (`cli/pty/readiness.ts`). Every submit
is confirmed by a fresh empty input box or a running turn; an unconfirmed submit raises an alert
instead of failing silently.

What goes into the paste is built by the role's own turn framing, not by a template here: see
[`docs/brain/README.md`](./docs/brain/README.md).

---

## §7 — The reply decoder

The persona's CLAUDE.md tells the CLI to emit responses in a specific
text-marker format (configured per-persona in `responseFormat`):

- **Open marker**: `🎤 Reply:`
- **Close marker**: `🎤 End`
- **Skip marker**: `🎤 Skip` (followed by `🎤 End`)

The decoder is a streaming state machine over the CLI's stdout. States:

- `idle` — looking for open marker
- `inReply` — accumulating text until close marker
- `inSkip` — accumulating reason until close marker (logged, not sent)

### Critical edge cases

1. **Markers split across chunks**: `pty.onData` can deliver `🎤 R` then
   `eply: hello 🎤` then `End`. The decoder must buffer partial markers
   at chunk boundaries.

2. **Multiple replies in one CLI turn**: rare but possible — the model
   might emit two `🎤 Reply: ... 🎤 End` blocks. Decoder must reset to
   `idle` after each close marker and look for another open.

3. **CLI noise around the markers**: progress indicators, tool-use
   transcripts, etc. Strip ANSI escape codes (CSI and OSC) before scanning.

4. **No close marker arrives**: model crashed or hung mid-response.
   Detect: if `inReply` for > N seconds (configurable, default 30s),
   close the block with whatever's buffered + emit a `reply.failed`
   event. Optionally restart the CLI to clear stuck state.

5. **Double-newline fallback**: voice decoder uses "two newlines in
   `inReply` state" as a soft close marker for when the model forgot
   the explicit `🎤 End`. Reasonable for chat too.

The implementation is `packages/daemon/src/personas/decoder.ts` (with its tests); markers come
from `persona.responseFormat`.

---

## Release checklist (before the repo goes public)

- [ ] No tie to the maintainer's private tooling, paths, notes or agents remains in the tracked tree.
- [x] The code is AGPL-3.0-only (`LICENSE`), the companion and world art is CC BY-NC-ND 4.0 (`LICENSE-ASSETS`), and
      the brand is reserved (`TRADEMARK.md`); the copyright holder is named in `README.md`, `TRADEMARK.md` and `CLA.md`.
- [ ] README with tagline, screenshot, 60-second pitch, quickstart, FAQ, and the "not a view bot" line.
- [ ] A quickstart from `git clone` to "first chat reply from a bot" in ≤ 10 minutes.
- [ ] `docs/engine/STREAMER_BOT_SETUP.md` with screenshots.
- [ ] A privacy page: all data local, no telemetry, no calls home; exactly what the user's CLI
      provider sees (their chat messages).
- [ ] A code of conduct (CONTRIBUTING.md is written).
- [ ] CI: typecheck + test on every PR; a release workflow (tag → build MSI → attach to the release).
- [ ] One short demo video or GIF in the README.
