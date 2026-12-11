# Contributing to Nakama

Thank you for wanting to help. This page says how to set up, which checks a change must pass, and how to propose it.
How the code is laid out: [ARCHITECTURE.md](./ARCHITECTURE.md). The five behaviours every change must keep:
[docs/PROMISES.md](./docs/PROMISES.md).

## Set up

You need what the [README](./README.md#what-your-pc-needs) lists for building from source: Windows 10 or 11 (64-bit),
Git, Node.js 24.15 or later, pnpm 11 (`corepack enable` picks up the pinned version), and, for the desktop window,
the Rust toolchain and WebView2. Then:

```sh
git clone <this repository's URL> Nakama
cd Nakama
pnpm install --frozen-lockfile
```

To work with live reload:

```sh
pnpm dev              # the whole desktop app (needs Rust)
pnpm dev:concurrent   # or: the daemon and the panel only, at http://127.0.0.1:1421 (no Rust)
pnpm dev:clean        # afterwards: stops this repo's dev processes
```

Developing uses your own data folder (`~/.nakama`) unless you point `NAKAMA_DATA_DIR` at a scratch folder, which is
wise while you test. Every variable Nakama reads is in [.env.example](./.env.example).

## Build from source

To build the desktop app from this source, you need what the app needs to run (Windows 10 or 11, 64-bit; see
[the README](./README.md#what-your-pc-needs)), plus:

| | |
|---|---|
| **Git** | Any recent version. |
| **Node.js** | 24.15 or later (`engines.node` in `package.json`). Check with `node --version`. |
| **pnpm** | 11. The exact version is pinned by `packageManager` in `package.json`; run `corepack enable` once and Node picks it up. |
| **Rust** | The stable toolchain from [rustup](https://rustup.rs), with the Microsoft C++ build tools it asks for on Windows. Check with `cargo --version`. |
| **WebView2** | Microsoft's [WebView2 runtime](https://developer.microsoft.com/microsoft-edge/webview2/), installed (Windows 11 has it). |

Run these in a terminal, one after the other:

```sh
git clone <this repository's URL> Nakama
cd Nakama
pnpm install --frozen-lockfile
pnpm build:release
```

`pnpm build:release` is the one build command. It builds the panel, the daemon and the desktop shell from the commit
you have checked out, checks that what it packed matches that commit file for file, and prints the path of the
finished `nakama.exe` as its last line. Run that file to start Nakama. How the build works inside:
[BUILD_INSTRUCTIONS.md](./BUILD_INSTRUCTIONS.md).

- **Only one Nakama runs at a time.** Quit any Nakama that is already running (tray › Quit) before you start the one
  you built, or the new one hands over to the running one and closes without a message.
- **A second data folder cannot run beside a Nakama that is already running.** A new data folder starts on port 3737,
  and if a Nakama already answers there, the app attaches to that one and shows its data instead. Quit the other
  Nakama first. If something else still answers on 3737 (a daemon you started from source, say), give the new folder
  its own port: write its `settings.json` by hand before the first start, as `{"port": 3738, "profile": null}`. The
  `"profile": null` is required, or the folder is read as an older install and the first run is skipped.
- **The data folder** is `~/.nakama` (`%USERPROFILE%\.nakama`), or `NAKAMA_DATA_DIR`. Nakama refuses to keep notes in
  a system folder such as `%TEMP%`. Inside it:

  | What | Where, inside the data folder |
  |---|---|
  | Settings, including the first-run record | `settings.json` |
  | Stored keys and passwords (scrambled, not encrypted) | `secrets/keys.json`, with its salt in `secrets/salt` |
  | Memories, personas and notes | their own folders, plain files you can read |
  | Logs | `logs/` |

- **Network:** the daemon and the panel's development server both listen on `127.0.0.1` only.
- **Source art** (the Blender `.blend` files) is not part of the repository: the shipped `.glb`, `.png` and `.json`
  files are the assets.

## The checks

Run these from the repo root before you propose a change. Each must pass.

| Check | Command | What it proves |
|---|---|---|
| Types | `pnpm typecheck` | Every package type-checks. `noUnusedLocals` is on (in `tsconfig.base.json`): an unused import or local fails it. |
| Build | `pnpm build:verify` | The panel, the contracts and the daemon build. |
| Tests | see below | The package suites and the script tests. |

## Running the tests

- **One package's vitest suites:** `pnpm --filter @nakama/<package> test`, where `<package>` is `contracts`,
  `daemon`, `ui` or `kit`. To run one file or folder, from inside the package: `pnpm exec vitest run <path>`.
- **The script and tool tests:** `pnpm test:node` (it runs `node scripts/dev/run-node-tests.mjs`). It runs every
  `*.test.mjs` under `scripts/` and `tools/` with Node's own test runner. One file: `node --test <path>`.
- **Everything:** `pnpm test` runs every package's suites, then the script tests. It is long; run the suites for what
  you changed while you work, and everything once before you propose the change.
- **The desktop shell's Rust tests:** `cargo test` in `src-tauri/`.
- **The UI's rules:** `node packages/ui/scripts/check-ui.mjs` (screens use the kit's components and tokens). How to
  change a screen step by step: [docs/ui/CHANGE_WORKFLOW.md](./docs/ui/CHANGE_WORKFLOW.md).
- **A world's manifest:** `node tools/world/manifest/validate.mjs`.

Tests sit beside the code they prove (`thing.ts` and `thing.test.ts`). A change in behaviour comes with a test that
fails without it.

## Keep the docs true

Each pillar's page in [docs/](./docs/README.md) ends with "Keep this page true": when your change moves a file,
renames a setting or changes what a user sees, fix the page in the same change. A contract page under
[docs/engine/contracts/](./docs/engine/contracts/README.md) carries a pinned block its module's test reads: change the
module and the page together.

## Proposing a change

- **A bug or an idea:** open an issue on this repository. For a bug, say what you did, what you expected and what
  happened, and attach the bug report from Settings › About and privacy › **Save a bug report** after reading it (it
  may hold conversation text).
- **A fix or a feature:** open a pull request. Keep it to one change, say what it changes and why, and say which of
  the checks above you ran. For anything large, open an issue first so we can agree on the shape before you build it.
- **A security problem:** never a public issue or pull request. Follow [SECURITY.md](./SECURITY.md).

**Your fork is public.** Anything you commit to a fork of this repository can be seen by anyone, and stays in its
history even after you delete it. Never commit your data folder, logs, bug reports, databases, API keys or tokens.
Work with `NAKAMA_DATA_DIR` pointed at a scratch folder, and check `git status` before every commit. CI refuses
databases, logs, test reports and `.nakama` paths, but it can't spot everything.

## Your contribution and its licence

Nakama's code is under the [GNU Affero General Public License v3.0 only](./LICENSE) (AGPL-3.0-only). Every
contributor agrees to the [Contributor Licence Agreement](./CLA.md) (it applies now, and is under legal review). In short:

- you keep your copyright, and grant the project owner the right to use your contribution and to **relicense** it,
  in Nakama or elsewhere, under any licence;
- no compensation is owed to you for it, now or later;
- the contribution is yours to give, and any part from someone else is named with its licence.

**How you agree.** On your first pull request, the `CLA` check comments with a link to the agreement. Read it, then
post this sentence as a comment on its own:

```
I agree to the Nakama Contributor Licence Agreement
```

The check then turns green. Your agreement is recorded with your GitHub account, the date and the version of the
agreement, and covers your later pull requests too. Everyone who authored a commit in the pull request agrees for
themselves, and each commit's author email must be linked to their GitHub account (Settings → Emails), or the check
can't match it. A pull request is merged only once the check is green.

The companion and world art is under CC BY-NC-ND 4.0 ([LICENSE-ASSETS](./LICENSE-ASSETS)). The Nakama name, logo
and icons are under no licence; see [TRADEMARK.md](./TRADEMARK.md).
