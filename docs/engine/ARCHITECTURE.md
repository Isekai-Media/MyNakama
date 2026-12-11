# Nakama — Engine Architecture & Decision Log

> Engine docs (`docs/engine/`). The CURRENT subsystem map + seams are in §0 below;
> the original Phase-1 **decision log** follows it (kept for the *why* behind early choices).
> New PC? → [`SETUP.md`](./SETUP.md). Engine gotchas → [`LEARNINGS.md`](./LEARNINGS.md).

---

## 0. Engine subsystems & seams (current)

Three processes, one machine, all local:

```
 Tauri v2 shell (Rust, src-tauri/)         spawns          Node daemon (@nakama/daemon, Fastify)
  · window · tray · single-instance   ───────────────►      HTTP + WS on 127.0.0.1:3737
  · daemon_url cmd · shutdown-on-close                       · personas (file store) · PTY pool
        │ loads frontend                                     · Streamer.bot WS client · settings
        ▼                                                    · avatar BRAIN + hub (/avatar WS)
 React UI (@nakama/ui, Vite/Tailwind, :1421) ◄── HTTP/WS ──► · voice sidecar proxy · entitlement
  · Avatar Studio · OBS overlay · Chat · Settings            · #104 orchestrator (coalescer/queue/channel)
  · three.js renderer (the companion executor)
```

**Avatar pipeline (the heart):** a chat/alert event → daemon **brain** (`avatar/brain.ts`, *scripted*,
no LLM) → an **AvatarCommand** (intent / say / scene / atmosphere) over the **`/avatar` WebSocket** →
the **renderer** (`ui/src/avatar/renderer/renderer.ts`, three.js) executes it. The renderer is a **swappable
executor**: the free `lite` tier is three.js in an OBS Browser Source / desktop window; the `ultra`
tier is a planned Unity sidecar speaking the same protocol. See [`AVATAR_ARCHITECTURE.md`](./AVATAR_ARCHITECTURE.md).

**The SEAMS (extension points — add a backend without touching the brain):**

| Seam | Where | What |
|---|---|---|
| **say → VoiceProvider** | `ui/src/avatar/speech/voice.ts` | `PocketVoiceProvider`, the only playback provider: the daemon's supervised Pocket worker (from the Voice Library's `contract/v1`) synthesizes, PCM streams over the voice socket into the overlay's audio graph. `renderer.say()` speaks the persona's stored voice; the brain is unchanged. → [`VOICE_ARCHITECTURE.md`](./VOICE_ARCHITECTURE.md) |
| **STTProvider** | `ui/src/avatar/speech/stt.ts` | `WebSpeech` push-to-talk floor + `LocalOnnx` scaffold. Voice-IN mirror of the say seam. |
| **ChatConnector** | (Phase PC) | Normalized multi-platform chat I/O (Twitch/Kick/YouTube). Today the source is Streamer.bot over WS → [`STREAMER_BOT_SETUP.md`](./STREAMER_BOT_SETUP.md). |
| **KnowledgeStore** | (memory phase) | Local DB + local embeddings (RAG) off the hot path — personal/viewer memory. |
| **#104 orchestrator** | `daemon/src/avatar/{coalescer,avatarChannel,avatarOrchestrator}.ts` | EventIngress → Coalescer(modulus) → PriorityQueue → AvatarChannel; a **persistent interactive CLI pool — subscription only, NEVER `claude -p`/API**. → [`EVENT_THROUGHPUT_ARCHITECTURE.md`](./EVENT_THROUGHPUT_ARCHITECTURE.md) |
| **AvatarCommand protocol** | `daemon/src/avatar/types.ts` ↔ `ui/src/api/avatar.ts` | The one JSON-line control protocol over `/avatar`. Keep the two unions in sync. |

**Pure spatial-brain modules** (`ui/src/avatar/`, no three.js/DOM → unit-tested headlessly): `nav.ts`
(slide-around collision), `props.ts` (slot placement + affordances), `wander.ts` (weighted roam),
`autoai.ts` (Sims-style scheduler), `framing.ts` (16:9 room math), `attention.ts` (fourth-wall turn).
The renderer is a thin adapter over them. Asset side of all this = the root [`../ENGINE_ASSET_CONTRACT.md`](../ENGINE_ASSET_CONTRACT.md).

**docs/engine/ index:** [`AVATAR_ARCHITECTURE.md`](./AVATAR_ARCHITECTURE.md) ·
[`AVATAR_RENDER_QUALITY.md`](./AVATAR_RENDER_QUALITY.md) ·
[`VOICE_ARCHITECTURE.md`](./VOICE_ARCHITECTURE.md) · [`VOICE_SETUP.md`](./VOICE_SETUP.md) ·
[`VOICE_TTS_LEARNINGS.md`](./VOICE_TTS_LEARNINGS.md) · [`EVENT_THROUGHPUT_ARCHITECTURE.md`](./EVENT_THROUGHPUT_ARCHITECTURE.md) ·
[`STREAMER_BOT_SETUP.md`](./STREAMER_BOT_SETUP.md) · [`SETUP.md`](./SETUP.md) · [`LEARNINGS.md`](./LEARNINGS.md).

---

## Phase-1 decision log (historical — the *why* behind early choices)

> **Historical.** Kept for the *why* behind early choices. How Nakama works today is § 0 above and the pillar pages in [`docs/README.md`](../README.md).

For the original *what* and *why* of Nakama, read [`BUILD_INSTRUCTIONS.md`](../../BUILD_INSTRUCTIONS.md)
first. This section picks up where that leaves off — answering the open questions in §18 and documenting
the dev-mode shortcuts taken in Phase 1.

---

## High-level shape

```
┌─────────────────────────────┐         ┌─────────────────────────────┐
│         Tauri shell         │         │      Node daemon (sidecar)  │
│  (Rust, src-tauri/)         │  spawn  │   @nakama/daemon, Fastify   │
│  ─ window, tray, lifecycle  │ ──────► │   ─ HTTP/WS on 127.0.0.1:3737│
│  ─ single-instance lock     │         │   ─ owns PTY processes      │
│  ─ ~500 LOC Rust target     │         │   ─ owns Streamer.bot WS    │
└─────────────────────────────┘         │   ─ owns persona configs    │
              │                         └─────────────────────────────┘
              │ loads frontend             ▲              ▲
              ▼                            │ HTTP         │ WS
┌─────────────────────────────┐            │              │
│        React frontend       │ ───────────┘──────────────┘
│   @nakama/ui (Vite, R19)    │
│   ─ Overview, Personas,     │
│     Chat, Settings, etc.    │
└─────────────────────────────┘
```

Three packages, one repo:

| Package | Path | Responsibility |
|---|---|---|
| Tauri shell | `src-tauri/` | Window, tray, single-instance lock, sidecar supervision (Phase 9+) |
| Daemon | `packages/daemon/` | All long-running work: PTY, SB, personas, server |
| UI | `packages/ui/` | React frontend served by Vite (dev) or daemon (prod) |

---

## §18 decisions

The BUILD_INSTRUCTIONS deferred four questions to the builder. Decisions:

### 1. Daemon-sidecar IPC: **localhost HTTP + WS on `:3737`**

Chosen because:

- The same server can serve the UI directly in prod (Vite-built static
  files) — only one process the shell needs to wait for.
- The frontend already talks to backends over `fetch` + `WebSocket`;
  no Tauri-specific IPC bindings to maintain.
- Future-proof: a polished OBS overlay browser source can hit the same
  endpoints if/when we add it; the user can monitor from another machine
  on their LAN (with a v2 auth layer).
- Settings-driven port avoids collisions if the user runs Nakama
  alongside other dev tools that grab 3737.

The Vite dev server proxies `/api` and `/ws` to the daemon (see
[`packages/ui/vite.config.ts`](../../packages/ui/vite.config.ts)) so dev and
prod both look like "frontend → /api on same origin." Means no `import.meta.env`
flag gymnastics.

### 2. Daemon bundling: **esbuild + Node SEA (deferred to Phase 9)**

`pkg` is unmaintained; `nexe` is slow to update for new Node releases.
The modern answer is:

1. Bundle the daemon to a single CommonJS file with esbuild
   (`esbuild --bundle --platform=node --target=node22 --outfile=dist/daemon.cjs`).
2. Inject the bundle into a Node binary via Node's
   `--experimental-sea-config` flow, producing
   `nakama-daemon-x86_64-pc-windows-msvc.exe`.
3. Ship the result as a Tauri resource (`tauri.conf.json` maps
   `build/desktop/` to the installed `daemon/` folder).

For Phase 1 we don't bundle yet. Dev runs the daemon out-of-process via
`pnpm dev:daemon` (which is just `tsx watch src/index.ts`). Tauri's
`beforeDevCommand` in [`tauri.conf.json`](../../src-tauri/tauri.conf.json)
runs `pnpm dev:concurrent`, starting the daemon and Vite together.

When Phase 9 lands the SEA bundle, `src-tauri/src/sidecar.rs` is where the
supervision code goes — the scaffold is already in place.

### 3. Don't bundle the Claude CLI

The CLI is bring-your-own. README + QUICKSTART instruct the user to
install Claude CLI / Codex / OpenRouter / Ollama themselves and point
the persona config at the binary. Bundling would:

- Bloat the MSI by ~100MB
- Make us responsible for keeping the CLI version current
- Surprise users who already have the CLI configured elsewhere

### 4. Updates: **GitHub Releases + Tauri updater plugin (deferred)**

V1 ships as a manual MSI download per release. V1.5 can add
`tauri-plugin-updater` once we have a code-signing cert and a stable
release cadence.

---

## Phase 1 scope (what's actually built right now)

- ✅ Repo skeleton + pnpm workspace
- ✅ Tauri shell with single-instance lock + main window
- ✅ Node daemon: Fastify on `:3737`, pino logging, settings loader
  (creates `~/.nakama/settings.json` on first run), graceful shutdown
- ✅ `GET /api/health` returning the documented shape
- ✅ React 19 + Vite + Tailwind v4 UI with one route: Overview, polling
  `/api/health` every 3s and displaying daemon + SB + persona status
- ✅ Vite proxy for `/api` and `/ws` to the daemon
- ✅ Placeholder icons (replace with real branding before public release)
- ✅ ARCHITECTURE.md (this file)

Smoke-test verified Phase 1:

```powershell
pnpm install
pnpm dev:concurrent        # daemon + ui together
# Browse http://127.0.0.1:1421 → "Daemon: Connected"
# Or:
pnpm dev                   # Tauri window opens, hits beforeDevCommand
```

---

## What's deliberately NOT built in Phase 1

Tracked against the BUILD_INSTRUCTIONS phase plan:

| Subsystem | Phase | Notes |
|---|---|---|
| Persona config CRUD | 2 | REST routes + file-canonical storage |
| node-pty integration | 3 | xterm.js wiring + PTY paste-detection trick (§6 of BUILD) |
| Streamer.bot WS client | 4 | `@streamerbot/client` or hand-rolled |
| Filter + decoder + injection | 5 | Port from an earlier Nakama prototype's voice decoder |
| SB DoAction + cooldown enforcement | 6 | Closes the loop |
| Emergency stop + JSONL logging | 7 | |
| Archetypes + scaffolder | 8 | |
| Bundling + MSI + polish | 9 | esbuild SEA, sidecar supervision |
| Privacy doc + release prep | 10 | |

---

## Code conventions

- **TS module imports use `.js` extensions** (NodeNext ESM convention).
  Source is `.ts`, tsc emits `.js`, Node resolves the emitted file.
  tsx handles `.ts → .ts → .js` resolution in dev. Same convention in
  daemon + UI.
- **`type` for type-only imports** (`import type { X } from './y.js'`).
  Enforced by `verbatimModuleSyntax` in `tsconfig.base.json`.
- **Strict mode + `noUncheckedIndexedAccess`** everywhere. Prevents the
  whole class of "I forgot the array might be empty" bugs.
- **One file = one concern**. Routes go in `server/routes/`, each route
  exports a single `register(app, deps)` function.
- **No barrels.** Direct paths only — better for tree-shaking and grep.

---

## Postmortem — the Tauri same-origin trap

> Symptom: in `pnpm tauri dev`, opening Personas → "Open CLI" → Start
> showed an empty xterm. The `/ws` control stream worked; only the PTY
> data stream was dead.

Two bugs stacked, both about how the frontend reaches the daemon.

### Bug 1 — Vite proxy must opt into WS upgrades per route

`packages/ui/vite.config.ts` had `ws: true` on the `/ws` block but **not**
on the `/api` block. The `/api/pty/:id` route is a WebSocket living under
the `/api` prefix; without `ws: true`, http-proxy-middleware treats the
`Upgrade: websocket` header as an ordinary HTTP request and the WS
silently fails its handshake.

Fix: split `/api/pty` into its own block with `ws: true`, placed BEFORE
the generic `/api` rule so it matches first. The simpler "add `ws: true`
to `/api`" also works (http-proxy-middleware ignores it for non-upgrade
requests) but the explicit two-block form documents intent.

### Bug 2 — `window.location.host` is not the daemon

The frontend's same-origin fetches and `new WebSocket("ws://...host/...")`
constructions work in dev because Vite proxies `/api` and `/ws` to
`127.0.0.1:3737`. In a built MSI there is **no Vite** — Tauri serves the
frontend from `tauri.localhost` and same-origin URLs reach nothing.

Fix: every URL goes through `packages/ui/src/lib/daemon.ts`. In dev it
returns `window.location.origin` so the Vite proxy stays in play. In a
built Tauri app it invokes a Rust command `daemon_url` (defined in
`src-tauri/src/lib.rs`) that resolves from `NAKAMA_DAEMON_URL` /
`NAKAMA_DAEMON_PORT` env vars or falls back to `http://127.0.0.1:3737`.

`initDaemonUrl()` runs once at boot in `main.tsx` before `createRoot`,
so by the time any component renders, `daemonHttpUrl(path)` and
`daemonWsUrl(path)` are safe to call synchronously.

### General principle

Whenever the UI calls a backend, ask **"is this same-origin?"** and don't
assume the answer. Tauri's frontend lives in its own protocol
(`tauri.localhost` on Windows). The daemon is a separate process on its
own port. Treat them as cross-origin services — explicit URL resolution
from the start.

---

## Open follow-ups (Phase 1 → Phase 2 handoff)

1. **Decide WebSocket shape**: the daemon needs a `/ws` route for the
   real-time event push to the UI (chat events, persona state, etc.).
   Phase 2 should add `@fastify/websocket` + an `eventBus.ts` that
   routes pub/sub events to subscribed clients.
2. **Settings UI**: `PUT /api/settings` + a Settings page so the user
   can change `port`, `dataDir`, SB URL without editing JSON by hand.
   Probably Phase 7 per the plan.
3. **Icons**: the current `src-tauri/icons/*.png` are a generated
   placeholder ("N" on a magenta circle, dark background). Real branding
   before public release.
4. **Build script for the daemon**: `pnpm --filter @nakama/daemon build`
   currently just runs `tsc`. Phase 9 replaces with esbuild + SEA.
