# Installing Nakama on Windows

This guide takes you from the download to meeting your companion. It takes a few
clicks, and you never need to be an administrator.

## Before you start

- **Windows 10 or 11, 64-bit.**
- **A brain:** one AI command-line tool, installed and signed in. Nakama can use
  [Claude Code](https://docs.anthropic.com/en/docs/claude-code/overview),
  [Codex CLI](https://github.com/openai/codex) or [Grok CLI](https://docs.x.ai/build/overview).
  Open it once and sign in before you start Nakama. Don't have one yet? You can still
  install Nakama and add a brain later: the companion appears, and says it needs one.
- **About 300 MB free** for the app, and about 1.7 GB more if you want the voice.

The full list is in the [README](../README.md#what-your-pc-needs).

## 1. Download

Open the [latest release](https://github.com/Isekai-Media/MyNakama/releases/latest) and,
under **Assets**, download the setup file: the one whose name ends in `-setup.exe`. The
first release's file is `Nakama_0.1.0_x64-setup.exe`; the number is the version, and it
changes with each release.

Your browser may say the file is not commonly downloaded. That is because Nakama is
new and small. Choose **Keep**.

### Check the download (optional, recommended)

Each release also has a file named `SHA256SUMS.txt`, with one line per file: its SHA-256
fingerprint, then its name. Download it from the same release, then in PowerShell, in
the folder that holds the setup file, run:

```powershell
Get-FileHash .\<the setup file's name> -Algorithm SHA256
```

The `Hash` it prints must match the line for that file name in `SHA256SUMS.txt` (case
does not matter). If it does not match, delete the file and do not run it.

## 2. Run the installer

Double-click the file.

### "Windows protected your PC"

Windows may show a blue window titled **"Windows protected your PC"**, with the words
"Microsoft Defender SmartScreen prevented an unrecognized app from starting." There is
a **Don't run** button and a small **More info** link.

**This is expected.** Windows shows it for apps that are not signed with a paid
code-signing certificate. Nakama is not signed yet, and
its source code is public for anyone to read. The window does not mean a virus was found.

To carry on:

1. Click **More info**. The window now shows the app's name and "Publisher: Unknown
   publisher".
2. Check that the file name shown matches the one you downloaded from the
   [Releases page](https://github.com/Isekai-Media/MyNakama/releases). If it does not,
   click **Don't run** and delete the file.
3. Click **Run anyway**.

If there is no **Run anyway** button, a policy on your PC blocks unsigned apps, and
Nakama cannot be installed there yet.

You only see this when you run the installer.

### The installer

- It installs Nakama **for you alone**, into `%LOCALAPPDATA%\Nakama`, with no admin
  prompt.
- It adds Nakama to the Start menu. On the last page you can tick **Create desktop
  shortcut**, and **Run Nakama** to open it straight away.
- If your PC lacks Microsoft's WebView2 (the part that draws Nakama's window), the
  installer fetches it quietly. Windows 11 already has it.

Nakama brings its own copy of everything else it needs to run. You don't need to install
Node.js, Python or anything else for Nakama itself.

## 3. The first run

Nakama opens on its logo, then asks a few short questions:

1. **Your name:** what your companion calls you.
2. **Do you stream?** Most people choose no. Choose yes and Nakama walks you through
   connecting Streamer.bot and OBS; the streamer parts of the app only appear for a
   streamer. You can turn streamer mode on later in Settings.
3. **Your brain:** Nakama lists the AI tools it found on your PC. Pick one and click
   next. If one is installed but not signed in, it says so. If none is found, it shows
   where to get one, and you can carry on without.
4. **The voice:** Nakama asks whether to install the voice engine, and says how big it
   is (about 1.2 GB to download, about 1.7 GB on disk). Say yes and it installs in the
   background while you carry on, with a progress bar. Say no and your companion talks in a speech bubble; you can install the
   voice later in Settings. If the download stops, it picks up where it left off.
5. **Your companion:** the dragon or the fox.
6. **Its persona:** a few short questions shape your companion's personality.
7. **Meet it.** "Meet <name> now?" Say yes and your companion appears on your desktop
   and greets you. Say later and you land on the Overview, with a big **Start** button.

At the end, Nakama also mentions **Connect an agent**, for people who want another AI
agent to use the companion. It is optional, and it lives on the Overview.

You only see the first run once. Everything you chose can be changed in Settings.

## Where things are

| What | Where |
|---|---|
| The app | `%LOCALAPPDATA%\Nakama` |
| Your companion's memories, personas, settings and logs | `%USERPROFILE%\.nakama` |
| The voice, if you installed it | `%USERPROFILE%\.nakama\voice` |
| Logs | `%USERPROFILE%\.nakama\logs` (Settings › About and privacy › **Open logs folder**) |
| Bug reports you save | `%USERPROFILE%\.nakama\bug-reports` |

## The voice download

When you install the voice, Nakama asks for each file at its publisher's own fixed
address, on one of four hosts: `www.python.org`, `download-r2.pytorch.org`,
`files.pythonhosted.org` and `huggingface.co`. A publisher may hand the file over to its
own download server (Hugging Face does); Nakama follows that only over https. Every file
is pinned to one version and checked against its published checksum before it is used. There is no search and no
login. What each part is and its licence: [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## Uninstall

Open Windows Settings › Apps, find **Nakama**, and choose **Uninstall**.

- The uninstaller removes the app, its shortcuts and its entry in the apps list.
- It **keeps your companion's memories** (`%USERPROFILE%\.nakama`), so if you install
  Nakama again, your companion still remembers you.
- To delete them too, tick **Also delete my companion's memories** in the uninstaller.
  It is unticked by default. This also deletes the voice, if you installed it.

## Something went wrong?

Settings › About and privacy › **Save a bug report** writes one file you can attach to a
GitHub issue. Read it first: it may hold what you said to your companion. A security
problem goes another way: see [SECURITY.md](../SECURITY.md).
