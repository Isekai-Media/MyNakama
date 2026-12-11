# Nakama 仲間

**A small companion that lives on your desktop, or in your stream.**

Nakama puts a living creature on your screen. It wanders, rests, naps, and notices
your day. You can talk to it. It remembers what you tell it, on your own PC. It thinks
with the AI command-line tool you already use. No account with us, no API key, no
subscription to Nakama, and no telemetry.

If you stream, it joins you as a co-host: it reads your chat, answers your viewers,
reacts to your alerts and sits in your OBS scene.

## Why you might want it

- **A companion that feels alive.** Pick a dragon or a Dark Fox. It lives in a
  see-through window on top of your desktop, moves on its own, and steps aside when a
  game or video goes fullscreen.
- **Bring your own brain.** Nakama runs on an AI CLI you already have and are signed
  in to: Claude Code, Codex or Grok. The first run finds what is installed and you pick
  one. You can change it later in Settings.
- **Talk to it out loud, if you want.** One button installs a local voice and local
  hearing, with 19 built-in voices. Everything runs on your own PC, on the CPU. No
  voice? It talks in a speech bubble, and you can type to it from **Open chat**.
- **It remembers, truthfully.** Its memory is plain notes in a folder on your PC. You
  can read, edit and delete every note. It asks before it changes anything of yours.
- **Personas.** The first run asks a few questions and builds your companion's
  persona for you. You can make more, each with its own personality and voice.
- **Made for streamers too.** Turn on streamer mode and Nakama connects to
  [Streamer.bot](https://streamer.bot) and OBS: chat replies, alerts, a chat overlay
  and the companion as an OBS browser source. It can take a look at your OBS scene,
  and those screenshots stay in one folder you control.
- **Let another agent drive it.** "Connect an agent" gives your coding agent a short
  set of instructions so the companion can become its mascot. Each connection is
  approved by you in the app.
- **It hides nothing.** The source code is public. Your data stays on your PC. Nothing
  is sent to us.

## Install the app

1. Download `Nakama_<version>_x64-setup.exe`.
2. Run it. **Windows may say "Windows protected your PC."** That is normal for Nakama:
   click **More info**, then **Run anyway**. Why, in [the install guide](./docs/INSTALL.md#windows-protected-your-pc).
3. Click through the installer. It installs for you alone, with no admin prompt.
4. Nakama opens on its first run (see [The first run](#the-first-run) below).

Every step, what goes where, and how to uninstall: [docs/INSTALL.md](./docs/INSTALL.md).
To build Nakama from this source instead, read on.

## What your PC needs

| | |
|---|---|
| **Windows** | Windows 10 or 11, 64-bit. The desktop build is Windows x64 only. Nakama is tested on Windows 11. |
| **WebView2** | Microsoft's WebView2 runtime. Windows 11 has it; on Windows 10, the installer fetches it once, and a source build needs it [installed](https://developer.microsoft.com/microsoft-edge/webview2/). |
| **A brain** | One AI CLI, installed and signed in: [Claude Code](https://docs.anthropic.com/en/docs/claude-code/overview), [Codex CLI](https://github.com/openai/codex) or [Grok CLI](https://docs.x.ai/build/overview). Nakama brings no AI of its own: without one, the companion still appears, but it cannot talk. |
| **Disk** | About 300 MB for the app. The optional voice downloads about 1.2 GB and uses about 1.7 GB. |
| **Memory** | About 1 GB for the app on its own. The voice adds about 1.7 GB while it runs. |
| **Graphics** | Any graphics chip that can draw WebGL, built-in chips included. |
| **For streamers** | [Streamer.bot](https://streamer.bot) and OBS Studio, your own copies. Nakama never installs or starts them. |

To build from source you also need:

| | |
|---|---|
| **Git** | Any recent version. |
| **Node.js** | 24.15 or later (`engines.node` in `package.json`). Check with `node --version`. |
| **pnpm** | 11. The exact version is pinned by `packageManager` in `package.json`; run `corepack enable` once and Node picks it up. |
| **Rust** | The stable toolchain from [rustup](https://rustup.rs), with the Microsoft C++ build tools it asks for on Windows. Check with `cargo --version`. |

## Build and run from source

Run these in a terminal, one after the other:

```sh
git clone <this repository's URL> Nakama
cd Nakama
pnpm install --frozen-lockfile
pnpm build:release
```

`pnpm build:release` is the one build command. It builds the panel, the daemon and the
desktop shell from the commit you have checked out, checks that what it packed matches
that commit file for file, and prints the path of the finished `nakama.exe` as its last
line. Run that file to start Nakama. **Only one Nakama runs at a time:** quit any Nakama that is
already running (tray › Quit) before you start the one you built, or the new one hands over to
the running one and closes without a message. How the build works inside:
[BUILD_INSTRUCTIONS.md](./BUILD_INSTRUCTIONS.md).

Source art (the Blender `.blend` files) is not part of the repository: the shipped `.glb`, `.png` and `.json`
files are the assets.

To work on Nakama with live reload instead, see [CONTRIBUTING.md](./CONTRIBUTING.md).

## The first run

The first time Nakama starts, it opens on its logo and asks a few short questions:
your name, whether you stream, which brain to use (it lists the AI CLIs it found), whether
to install the voice, your companion, and its persona. Then you meet your companion.
Each step is described in [docs/INSTALL.md](./docs/INSTALL.md#3-the-first-run).

Nakama records that the first run is done in its settings. **Every later start goes straight
to the app**, with your companion; everything you chose can be changed in Settings.

## Where your data lives

Everything Nakama keeps is in one folder: `~/.nakama` (on Windows, `%USERPROFILE%\.nakama`).
Set `NAKAMA_DATA_DIR` to a folder of your choice to keep it somewhere else.

- **Keep the data folder out of system folders such as `%TEMP%`:** Nakama refuses to keep notes there.
- **A second data folder cannot run beside a Nakama that is already running.** A new data folder
  starts on port 3737, and if a Nakama already answers there, the app attaches to that one and
  shows its data instead. Quit the other Nakama first. If something else still answers on 3737
  (a daemon you started from source, say), give the new folder its own port: write its
  `settings.json` by hand before the first start, as `{"port": 3738, "profile": null}`: the
  `"profile": null` is required, or the folder is read as an older install and the first run is
  skipped.

| What | Where, inside the data folder |
|---|---|
| Settings, including the first-run record | `settings.json` |
| Stored keys and passwords | `secrets/keys.json`, with its salt in `secrets/salt` |
| Memories, personas and notes | their own folders, plain files you can read |
| Logs | `logs/` (Settings › About and privacy › **Open logs folder**) |

**Be aware: a stored password is scrambled, not encrypted.** Nakama scrambles the
Streamer.bot password (and the OBS one) before it writes it to `secrets/keys.json`, so it is
never in plain text. But the key that unscrambles it sits beside it in the same folder, so
anyone who can read your data folder can read the password. Keep your data folder private, as you would
your browser profile.

## Environment variables

Nakama needs none to run. [`.env.example`](./.env.example) lists every variable it reads,
each with its default and one line on what it does. Nakama does not load a `.env` file by
itself: set a variable in the terminal, or the Windows user environment, that starts Nakama.

The one most people want is `NAKAMA_STREAMERBOT_PASSWORD`. Set it, and Nakama uses that
password for Streamer.bot and never writes it to disk; it wins over a password saved in
the app.

## Network

Nakama's background service (the daemon) listens on **127.0.0.1 only**, port 3737 by
default: it can be reached from your own PC and from nothing else on your network. The
panel's development server also listens on 127.0.0.1 only.

## Something wrong?

- **Logs** are in the `logs` folder inside the data folder (see above).
- **To report a bug,** go to Settings › About and privacy › **Save a bug report**. It
  writes one text file on your PC and tells you what is in it. Attach that file to a new
  issue on this repository. Read it first: **the file may hold conversation text**, what
  you said to your companion and what it said back. Nakama never sends it anywhere.
- **A security problem is never a public issue.** See [SECURITY.md](./SECURITY.md).

## Not a view bot

Nakama drives **bot accounts the streamer owns and has registered with
Streamer.bot**. It does not simulate viewers, fake engagement, or evade
platform ToS.

## The promises

Five behaviours the code keeps, whatever changes: it listens only to you, it answers
every time, it remembers truthfully, it never gets in the way, and it hides nothing.
They are written out in [docs/PROMISES.md](./docs/PROMISES.md).

## For developers

- [ARCHITECTURE.md](./ARCHITECTURE.md): the packages, the shell, the scripts and tools, and how they fit.
- [CONTRIBUTING.md](./CONTRIBUTING.md): the checks, the tests, and how to propose a change.
- [docs/README.md](./docs/README.md): every doc. One page per pillar, each the place to start on that part:
  [brain](./docs/brain/README.md), [memory](./docs/memory/README.md), [chat and stream](./docs/stream/README.md),
  [voice](./docs/voice/README.md), [companion engine](./docs/engine/README.md), [animation](./docs/animation/README.md),
  [world](./docs/world/README.md), [app and desktop shell](./docs/app/README.md).

## Licence and notices

Copyright 2026 Isekai Rudy. Nakama comes under three sets of terms:

- **The code** is free and open source, under the [GNU Affero General Public License v3.0 only](./LICENSE)
  (AGPL-3.0-only).
- **The companion and world art** (the companion models, clips and pictures, and the worlds) is under
  [CC BY-NC-ND 4.0](./LICENSE-ASSETS). [`LICENSE-ASSETS`](./LICENSE-ASSETS) lists the paths it covers.
- **The brand** (the Nakama name, logo, icons and favicons) is reserved; see [TRADEMARK.md](./TRADEMARK.md).

Any future paid module or cosmetic comes under its own terms. Contributions come under the
[contributor agreement](./CLA.md), a draft.

The optional voice is not part of Nakama's code and is not in the installer. Its parts
(Pocket TTS by Kyutai, Nemotron by NVIDIA, Python and its packages) each keep their own
licence, and the 19 voices carry their credits. All of it is listed in
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md), with the licence texts in
[`licenses/`](./licenses/).
