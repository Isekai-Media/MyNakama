# Nakama's architecture

How the code is laid out, which way imports flow, and how to run and test each part. For what Nakama does, see the
[README](./README.md); for the checks and how to propose a change, [CONTRIBUTING.md](./CONTRIBUTING.md); for each
pillar in depth (brain, memory, stream, voice, engine, animation, world, app), [docs/README.md](./docs/README.md).

## What it is

Nakama is a pnpm workspace with four TypeScript packages and one Rust desktop shell:

- **`packages/daemon`** (`@nakama/daemon`): the Node service that does the work. It runs the brain CLI in a local
  terminal, keeps memory, talks to Streamer.bot and OBS, runs the voice, and serves the panel and the overlays over
  HTTP and WebSocket on 127.0.0.1.
- **`packages/ui`** (`@nakama/ui`): the React panel (Vite) and the companion's engine (three.js): the renderer, the
  animation state machine, the navigator, the stage. The same build draws the desktop companion, the OBS overlays and
  the app's pages.
- **`packages/kit`** (`@nakama/kit`): the shared React components and design tokens, with a gallery of every component.
- **`packages/contracts`** (`@nakama/contracts`): the types and small pure functions the daemon and the UI share.
- **`src-tauri`**: the Tauri 2 desktop shell. It starts and owns the daemon, opens the panel and the see-through
  companion window, and holds the Windows-only pieces (tray, displays, start with Windows, the installer's settings).

Around them: `scripts/` (build, companion import, dev stand-ins, filming), `tools/` (the world tools), and `library/`
(the companions, worlds and atmospheres that ship with the app).

## The layers and the import direction

```
src-tauri (Rust)   starts the daemon, opens the windows, signs moderation actions
     │ process + HTTP on 127.0.0.1
packages/daemon  ◄──── HTTP / WebSocket ────►  packages/ui ──► packages/kit
     │                                              │
     └────────────►  packages/contracts  ◄──────────┘
```

- **The daemon and the UI share code only through `@nakama/contracts`.** No daemon file imports the UI's source, and no
  UI file imports the daemon's. Each side has a test that fails on a crossing (`contractsBoundary.test.ts` in
  `packages/daemon/src` and `packages/ui/src`).
- **Contracts import only contracts**, so every module loads in a browser and in Node alike.
- **The kit imports nothing by package name.** The UI imports the kit; the kit never imports the UI. The UI's rule
  checker (`packages/ui/scripts/check-ui.mjs`) keeps screens on the kit's components and tokens.
- **Inside the daemon**, `src/index.ts` is the composition root: it builds every service once and wires them.
  `server/` holds the HTTP and WebSocket routes. The feature areas (`brain/`, `memory/`, `stream/`, `voice/`, `avatar/`
  and the rest) sit under it and do not import `server/`; they stand on `core/` (logging, safe file writes, the key
  store), `settings/` and `cli/` (the brain CLI in a local terminal).
- **Inside the UI**, `main.tsx` boots the app. `shell/` and `pages/` are the panel; `presenter/` drives the desktop
  companion window; `avatar/` is the engine. Pages call the daemon through `api/` and hold state in `store/`. The engine
  does not import the pages.
- **The shell** talks to the daemon only as a process it starts and an HTTP address on 127.0.0.1.

## The folder tree (two levels)

```
packages/
  contracts/src/     one module per shared area (avatar, brain, chat, settings, voice, …)
  daemon/src/        index.ts (composition root), server/, brain/, memory/, stream/, voice/, avatar/, personas/,
                     plugins/, onboarding/, security/, diagnostics/, entitlement/, settings/, cli/, core/
  daemon/voice-runtime/   the voice worker scripts that ship beside the daemon
  ui/src/            main.tsx, App.tsx, shell/, pages/, onboarding/, presenter/, avatar/, voice/, api/, adapters/,
                     store/, hooks/, components/, lib/, styles/, boot/
  ui/scripts/        check-ui.mjs, the UI's rule checker
  kit/               src/ (components, tokens), gallery/ (every component on one page), test/, SPEC.md
src-tauri/
  src/               main.rs, lib.rs and one module per concern (sidecar, window, tray, presenter, displays, …)
  nsis/              the installer's hooks and strings
  capabilities/, permissions/, icons/, tauri.conf.json
scripts/
  build/             bundle-daemon.mjs, bundleCompanions.mjs, build-installer.mjs, bundle-smoke.mjs, …
  companion/         import-companion.mjs, companion-package.mjs
  dev/               run-node-tests.mjs, dev-clean.mjs, brain-stand-in.mjs, mocks/ (fake Streamer.bot, fake CLI)
  film/              headless capture and filming of the panel and the companion
tools/
  world/             blender/ (world builders), manifest/ (the scene.json validator and its tests)
library/
  companions/        <family>/<id>/: companion.json, model/, clips/, face/
  worlds/            <id>/: scene.json, world.glb, thumb.png; scene.schema.json
  atmospheres/       sky and weather presets
docs/                one folder per pillar, plus the contracts the engine pins
```

## Where shared code lives

- **Types and pure rules both sides need** (message shapes, settings, the phrase chunker, the onboarding record):
  `packages/contracts/src/`.
- **Components, tokens and icons** for any screen: `packages/kit/src/`.
- **Daemon helpers** every feature uses (logger, atomic writes, the key store): `packages/daemon/src/core/`.
- **Engine contracts** (the rules a companion, clip or world must meet): `packages/ui/src/avatar/contracts/`, each
  pinned to a page in [docs/engine/contracts/](./docs/engine/contracts/README.md).
- **Node helpers for scripts** stay beside the scripts that use them (`scripts/film/lib/`, `tools/world/manifest/`).

## How to run it

From the repo root, after `pnpm install --frozen-lockfile`:

| What | Command |
|---|---|
| The whole desktop app, live reload (needs Rust) | `pnpm dev` |
| The daemon and the panel in a browser, no Rust | `pnpm dev:concurrent`, then open http://127.0.0.1:1421 |
| Stop this repo's dev processes afterwards | `pnpm dev:clean` |
| The kit's component gallery | `pnpm --filter @nakama/kit gallery` |
| The release build (prints the exe's path) | `pnpm build:release` |

## How to test it

| What | Command |
|---|---|
| Types, every package | `pnpm typecheck` |
| One package's tests (vitest) | `pnpm --filter @nakama/<package> test` |
| The script and tool tests (`*.test.mjs` under `scripts/` and `tools/`) | `pnpm test:node` |
| The shell's Rust tests | `cargo test` in `src-tauri/` |
| The UI's rules | `node packages/ui/scripts/check-ui.mjs` |
| The panel, contracts and daemon build | `pnpm build:verify` |
| A world's manifest | `node tools/world/manifest/validate.mjs` |

More on each in [CONTRIBUTING.md](./CONTRIBUTING.md).
