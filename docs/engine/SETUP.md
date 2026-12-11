# Engine — fresh-PC setup (clone → run from zero)

> Goal: a clean machine reaches a **running Nakama** by following only this file.
> Architecture → [`ARCHITECTURE.md`](./ARCHITECTURE.md). Gotchas → [`LEARNINGS.md`](./LEARNINGS.md).

## 0. Prerequisites

| Tool | Version | Notes |
|---|---|---|
| **Node** | ≥ 24.15 (`engines.node` in `package.json`) | `node -v` |
| **pnpm** | 11 — the exact version is pinned by `packageManager` in `package.json` | `corepack enable` picks up the pin |
| **Rust toolchain** | stable | only for the **Tauri desktop shell**: `rustup` + (Windows) MSVC build tools + WebView2 (ships with Win11). Skip if you only run the web UI. |
| **Git** | any | |

> You can run the whole app **without Rust** in the browser (web-only mode, step 2b) — Rust is only for the desktop window and the MSI.

## 1. Clone + install

```bash
git clone <repo> Nakama && cd Nakama
pnpm install --frozen-lockfile   # the workspace: packages/ui + packages/daemon
```

The build-script allow list lives in `pnpm-workspace.yaml` (`allowBuilds`), so a plain
install writes no tracked file. Workspace layout: `packages/daemon` (Node/Fastify backend) ·
`packages/ui` (React/Vite frontend) · `src-tauri` (Rust shell) · `docs/`.

> **Fresh-PC restore:** the **shipped v1 asset set is committed in this repo** — `library/companions/`
> (the Dragon and the Fox) + `library/worlds/` (the OBS world and the Stone one) — so a clone restores a working companion with no extra
> downloads. Any local staging folder under `library/` stays out of git.
> Authoring tools (Blender, the clip and voice authoring tools) are separate systems and are not
> needed to run Nakama.

## 2. Run

**2a — full desktop app (needs Rust):**
```bash
pnpm dev          # = `tauri dev`: builds the Rust shell, which spawns the daemon + UI and opens the window
```

**2b — web-only (no Rust, fastest for engine work):**
```bash
pnpm dev:concurrent     # runs the daemon + the Vite UI together
# then open http://127.0.0.1:1421
pnpm dev:clean          # afterwards: stops this repo's tsx/vite processes
```
Individually: `pnpm dev:daemon` (tsx-watch daemon) · `pnpm dev:ui` (Vite).

Optional local stand-ins, none needed to boot: `node scripts/dev/mocks/mock-sb-server.mjs` (a fake
Streamer.bot on :8080; the daemon retries every 5 s without one) and
`node scripts/dev/mocks/mock-persona-cli.mjs` (a fake persona CLI).

### Ports & wiring
- **UI:** `http://127.0.0.1:1421` (Vite, `strictPort`). **Daemon:** `http://127.0.0.1:3737` (Fastify, HTTP + WS).
- Vite proxies `/api`, `/ws`, `/avatar`, `/api/pty` → the daemon (see `packages/ui/vite.config.ts`).
- Health check: `curl http://127.0.0.1:3737/api/health` → `{"ok":true,...}`.
- The daemon's own port comes from its `settings.json` (in the data dir, `~/.nakama` by default).

### Env vars (all optional)
| Var | Purpose |
|---|---|
| `NAKAMA_DAEMON_URL` / `NAKAMA_DAEMON_PORT` | Point the UI proxy and the shell at a non-default daemon address. They do **not** move the daemon itself (its port is in `settings.json`). |
| `NAKAMA_DATA_DIR` | Move the data dir. Nakama ships no persona: the first run makes the user's own. |
| `NAKAMA_LIBRARY` | Prod asset root for companions/worlds/props (else a `library/` found walking up from the daemon, or `~/.nakama/library`). |
| Voice sidecar (**retired 2026-11-04**) | `NAKAMA_CHATTERBOX_PYTHON` / `_SCRIPT` / `_HF` / `_HEALTH` / `_SAY` once started the Chatterbox GPU sidecar. That sidecar has left Nakama (the daemon's `voice/sidecar.ts` and the UI's `api/voice.ts` client were deleted), so these variables now do nothing. The voice is Pocket TTS from the Voice Library: see [`VOICE_SETUP.md`](./VOICE_SETUP.md). |
| Every variable | Listed with a one-line comment in [`../../.env.example`](../../.env.example). Nothing loads a `.env` automatically. |

## 3. Where assets live
- **Dev:** `Nakama/library/` → `library/companions/<family>/<id>/{companion.json,…}`,
  `library/worlds/<id>/{world.glb,scene.json}`. Lighting is the engine's built-in atmosphere presets (in code) and each
  world's own tint keys; the library ships no atmospheres.
- **Prod:** the same layout under `NAKAMA_LIBRARY` / `~/.nakama/library/`. **Personas:** `~/.nakama/personas/`.
- Asset authoring contract: [`../ENGINE_ASSET_CONTRACT.md`](../ENGINE_ASSET_CONTRACT.md).

## 4. Verify (the suites)
```bash
pnpm typecheck                       # tsc --noEmit, both packages
pnpm test                            # all vitest suites (UI + daemon)
pnpm --filter @nakama/ui test        # UI only (avatar pure modules, voice, stt…)
pnpm --filter @nakama/daemon test    # daemon only (brain, dispatcher, settings…)
pnpm build                           # build:ui (tsc + vite) + build:daemon
pnpm build:desktop                   # Tauri build: the shell + an MSI that bundles the daemon (needs Rust)
pnpm build:desktop:offline           # the same, with the offline WebView2 installer (`*_offline.msi`)
```
While a desktop build is running, build into a separate `CARGO_TARGET_DIR` so the open
executable is not replaced.

## 5. Try it
Open **Avatar Studio** (UI) → load a model → **Speak sample** (free web-speech works with no extra setup).
- **Dev tier-toggle:** Settings → *Voice & tier* → Auto / Lite / Pro / Ultra forces the entitlement tier
  with no purchase (`POST /api/entitlement/dev-override`) + a 3-day Pro-trial button.
- **Chat source (optional):** Streamer.bot — see [`STREAMER_BOT_SETUP.md`](./STREAMER_BOT_SETUP.md).
- **Local voice:** [`../voice/README.md`](../voice/README.md). **Pro voice:** the Chatterbox sidecar was **retired 2026-11-04**. The voice is Pocket TTS from the Voice Library: see [`VOICE_SETUP.md`](./VOICE_SETUP.md).
- **OBS overlay:** add a Browser Source at `http://127.0.0.1:1421/overlay/avatar?persona=<id>` in dev.
  The daemon also serves the built overlay pages (`/overlay/avatar`, `/overlay/chat`) on `:3737`,
  so the desktop app needs no dev server.

## 6. Gotchas that bite on a fresh machine
See [`LEARNINGS.md`](./LEARNINGS.md) — the highlights: run `pnpm typecheck` (vitest alone won't catch
`noUncheckedIndexedAccess`); local UI imports need the **`.ts`** extension; daemon **route** changes need
the tsx-watch daemon to reload (restart if a new route 404s); the big Vite chunk-size warning
(three + its loaders) is expected, not a regression. Speech needs the shared Voice Library published
(see [`VOICE_SETUP.md`](./VOICE_SETUP.md)); Nakama installs no speech engine of its own.
