# MyNakama

MyNakama is the home of **Nakama 仲間**, a free desktop companion for Windows: a dragon or a fox that lives on your
screen, talks with you through Claude Code, Codex CLI or Grok CLI (more are planned), and remembers you on your own PC. It is for
anyone who wants a small living companion on their desktop, and for streamers who want a co-host that reads chat,
reacts to alerts and sits in their OBS scene.

<!-- demo -->

**Version 0.x, Windows only for now. Mac is coming soon.** This is an early release: expect bugs, and please
[report them](#something-wrong).

## Install on Windows

1. Open the [latest release](https://github.com/Isekai-Media/MyNakama/releases/latest).
2. Under **Assets**, download the setup file, the one whose name ends in `-setup.exe`.
3. *(Optional, recommended)* Check the download. Download `SHA256SUMS.txt` from the same release, then in PowerShell,
   in the folder that holds the setup file, run:

   ```powershell
   Get-FileHash .\<the setup file's name> -Algorithm SHA256
   ```

   The `Hash` it prints must match the line for that file name in `SHA256SUMS.txt` (case does not matter). If it does
   not match, delete the file and do not run it.
4. Double-click the setup file. It installs Nakama for you alone, with no admin prompt, and adds it to the Start menu.

**If Windows says "Windows protected your PC"** with "Publisher: Unknown publisher": Nakama is not signed with a paid
code-signing certificate yet, and SmartScreen warns about every new unsigned app. It is not a virus verdict. Click
**More info**, check that the file name shown is the one you downloaded from the release page, then click
**Run anyway**. If there is no **Run anyway** button, a policy on your PC blocks unsigned apps, and Nakama cannot be
installed there yet.

Every step, where things go, and how to uninstall: [the install guide](./docs/INSTALL.md).

### Mac

Coming soon. There is no Mac build yet.

## What your PC needs

| | |
|---|---|
| **Windows** | Windows 10 or 11, 64-bit. Nakama is tested on Windows 11. |
| **WebView2** | Microsoft's WebView2 runtime. Windows 11 has it; on Windows 10, the installer fetches it once. |
| **A brain** | One of these AI CLIs, installed and signed in: [Claude Code](https://docs.anthropic.com/en/docs/claude-code/overview), [Codex CLI](https://github.com/openai/codex) or [Grok CLI](https://docs.x.ai/build/overview) (more are planned). Nakama brings no AI of its own and asks for no API key: without a CLI, the companion still appears, but it cannot talk. |
| **Disk** | About 300 MB for the app. The optional voice downloads about 1.2 GB and uses about 1.7 GB. |
| **Memory** | About 1 GB for the app on its own. The voice adds about 1.7 GB while it runs. |
| **Graphics** | Any graphics chip that can draw WebGL, built-in chips included. |
| **For streamers** | [Streamer.bot](https://streamer.bot) and OBS Studio, your own copies. Nakama never installs or starts them. |

## Quick start

Nakama opens on its first run (or from the Start menu) on its logo and asks a few short questions: your name,
whether you stream, which brain to use (it lists the AI CLIs it found), whether to install the voice, your companion,
and its persona. Then you meet your companion, in a see-through window on your desktop.

Say hello: speak to it if you installed the voice, or type to it from **Open chat**. Every later start goes straight
to your companion, and everything you chose can be changed in **Settings**. Each first-run step is described in
[the install guide](./docs/INSTALL.md#3-the-first-run).

## Features

- **A companion that feels alive.** A dragon or a Dark Fox that wanders, rests, naps, and steps aside when a game or
  video goes fullscreen.
- **Bring your own brain.** It thinks with Claude Code, Codex CLI or Grok CLI (more are planned), whichever you have and are signed in to. No account with us, no
  API key, no subscription to Nakama, and no telemetry.
- **Talk out loud, if you want.** One button installs a local voice and local hearing, with 19 built-in voices,
  running on your own CPU. No voice? It talks in a speech bubble.
- **It remembers, truthfully.** Its memory is plain notes in a folder on your PC that you can read, edit and delete.
  It asks before it changes anything of yours.
- **A co-host for streamers.** Streamer mode connects to [Streamer.bot](https://streamer.bot) and OBS: chat replies,
  alerts, a chat overlay, and the companion as an OBS browser source.

## Your data and your network

- **Your data stays on your PC.** Everything Nakama keeps is in one folder, `%USERPROFILE%\.nakama` (set
  `NAKAMA_DATA_DIR` to keep it elsewhere, outside system folders such as `%TEMP%`). Nothing is sent to us.
- **A stored password is scrambled, not encrypted.** The Streamer.bot and OBS passwords are never written in plain
  text, but the key that unscrambles them sits in the same folder, so anyone who can read your data folder can read
  them. Keep that folder private, as you would your browser profile. To keep the Streamer.bot password off disk
  entirely, set `NAKAMA_STREAMERBOT_PASSWORD` in the environment that starts Nakama.
- **Nothing outside your PC can reach it.** Nakama's background service listens on `127.0.0.1` only (port 3737 by
  default).
- **You approve every outside agent.** **Connect an agent** gives your coding agent a short set of instructions so the
  companion can become its mascot; each connection is approved by you in the app.
- **OBS screenshots stay put.** When the companion takes a look at your OBS scene, those screenshots stay in one
  folder you control.
- **Not a view bot.** Nakama drives bot accounts the streamer owns and has registered with Streamer.bot. It does not
  simulate viewers, fake engagement, or evade platform ToS.
- **Five promises the code keeps:** it listens only to you, it answers every time, it remembers truthfully, it never
  gets in the way, and it hides nothing. They are written out in [docs/PROMISES.md](./docs/PROMISES.md).

Every environment variable Nakama reads is in [`.env.example`](./.env.example); it needs none to run. Nakama does not
load a `.env` file by itself: set a variable in the terminal, or the Windows user environment, that starts Nakama.

## Something wrong?

This is 0.x, so bugs are expected. When you meet one:

1. Go to Settings › About and privacy › **Save a bug report**. It writes one text file on your PC and tells you what
   is in it. **Read it first: it may hold conversation text**, what you said to your companion and what it said back.
   Nakama never sends it anywhere.
2. Open a new issue on [this repository's Issues page](https://github.com/Isekai-Media/MyNakama/issues), say what you
   did, what you expected and what happened, and attach the file.

Logs are in the `logs` folder inside the data folder (Settings › About and privacy › **Open logs folder**).
**A security problem is never a public issue:** follow [SECURITY.md](./SECURITY.md).

## Contributing

Contributions are welcome. [CONTRIBUTING.md](./CONTRIBUTING.md) says how to build Nakama from source, which checks a
change must pass, and how to propose it. The maintainer reviews every pull request, and a pull request is merged only
once its author has signed the [Contributor Licence Agreement](./CLA.md) (it applies now, and is under legal review).
Please follow the [code of conduct](./CODE_OF_CONDUCT.md).

How the code is laid out: [ARCHITECTURE.md](./ARCHITECTURE.md). Every doc, one page per part of the app:
[docs/README.md](./docs/README.md).

## Licence

Copyright 2026 Isekai Rudy. Nakama comes under three sets of terms:

- **The code** is free and open source, under the [GNU Affero General Public License v3.0 only](./LICENSE)
  (AGPL-3.0-only).
- **The companion and world art** (the companion models, clips and pictures, and the worlds) is under
  [CC BY-NC-ND 4.0](./LICENSE-ASSETS), which lists the paths it covers.
- **The brand** (the Nakama name, logo, icons and favicons) is reserved; see [TRADEMARK.md](./TRADEMARK.md).

Any future paid module or cosmetic comes under its own terms. The optional voice is not part of Nakama's code and is
not in the installer: its parts (Pocket TTS by Kyutai, Nemotron by NVIDIA, Python and its packages) keep their own
licences, and the 19 voices carry their credits, all listed in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md),
with the licence texts in [`licenses/`](./licenses/).
