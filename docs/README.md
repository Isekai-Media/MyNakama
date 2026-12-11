# Nakama docs — index

**Before any code, read [PROMISES.md](./PROMISES.md): the five behaviours every change must keep.**

Start with the root [`README.md`](../README.md), then [`engine/SETUP.md`](./engine/SETUP.md) to run the app.
Runtime settings live in `~/.nakama/settings.json` (the daemon's data folder) and in the `NAKAMA_*` variables
listed in [`../.env.example`](../.env.example).

## How Nakama is built
Three processes on the user's PC. The **Tauri shell** (`src-tauri/`) owns the windows and starts the **daemon**
(`packages/daemon`, Node on `127.0.0.1:3737`), which owns the companion's brain, memory, voice and stream. The
**panel** (`packages/ui`, React) is every screen and overlay, built from the component kit (`packages/kit`). Shapes
shared across the three live in `packages/contracts`. The companion thinks with the AI CLI the user already has.

## The pillars
One short page per pillar: what it does, its main parts and how they talk, where the code lives, how it is tested.

| Pillar | What it covers |
|---|---|
| [Brain](./brain/README.md) | The user's AI CLI as the companion's mind: roles, transports, the turn, the brain bus. |
| [Memory](./memory/README.md) | Notes, the notebook, the record and viewers, all on the user's PC; the Data Scientist and its gate. |
| [Chat and stream](./stream/README.md) | Streamer.bot, chat replies, alerts, OBS, moderation. Streamer profile only. |
| [Voice](./voice/README.md) | The one-button voice install, speech and hearing workers, the say lane. |
| [Companion engine](./engine/README.md) | The renderer, state machine, navigator, director, stage and presenters. |
| [Animation](./animation/README.md) | Companion models, clips and manifests, and how they come into the repo. |
| [World](./world/README.md) | Worlds, props and the scene manifest. |
| [App and desktop shell](./app/README.md) | The shell, the daemon's server, the panel, the first run, Connect an agent, the installer. |

**Keeping docs current.** A change that alters how a pillar works updates that pillar's page in the same branch.
Every statement in a pillar page is true of `main`; when it stops being true, the page changes with the code.

## Across every pillar
| Doc | What it is |
|---|---|
| [PROMISES.md](./PROMISES.md) | The five behaviours every change must keep. |
| [engine/SECURITY.md](./engine/SECURITY.md) | The chat → CLI security model. |
| [ENGINE_ASSET_CONTRACT.md](./ENGINE_ASSET_CONTRACT.md) | How models, clips, worlds, props and voices must be built for the engine to drive them. |
| [INSTALL.md](./INSTALL.md) | Installing Nakama, as a user. |
| [CODEX.md](./CODEX.md), [GROK.md](./GROK.md) | Using Codex or Grok as the companion's brain. |
| [PRODUCT_ROADMAP.md](./PRODUCT_ROADMAP.md) | Tiers, phases and hard constraints. |
| [../BUILD_INSTRUCTIONS.md](../BUILD_INSTRUCTIONS.md) | How Nakama is put together, built and packaged. |

---

## Deeper docs

### Brain — `docs/brain/`
| Doc | What it is |
|---|---|
| [brain/return-path.md](./brain/return-path.md) | How a helper CLI's result reaches the Brain. |

### App UI — `docs/ui/` and `packages/kit/`
Every screen is built from the component kit, and from nothing else. Read these before changing any screen.

| Doc | What it is |
|---|---|
| [ui/ARCHITECTURE.md](./ui/ARCHITECTURE.md) | **Entry point.** The layers (kit → adapters → shell → screens), what each owns, the page frame every screen sits in, themes. |
| [ui/CHANGE_WORKFLOW.md](./ui/CHANGE_WORKFLOW.md) | **The recipe for any UI change:** find it in the kit → change it in the kit → prove it there → promote it to the screen → prove the screen. Commands and pass conditions per step. |
| [../packages/kit/SPEC.md](../packages/kit/SPEC.md) | The design standard: type, spacing, colour roles, each component's purpose and rules, and the map from Nakama data to components. |
| [../packages/kit/README.md](../packages/kit/README.md) | Running the gallery; adding a component or a theme. |

### Engine — `docs/engine/`
| Doc | What it is |
|---|---|
| [engine/ARCHITECTURE.md](./engine/ARCHITECTURE.md) | §0 the subsystem map and seams, then the historical Phase-1 decision log. |
| [engine/contracts/](./engine/contracts/README.md) | Stage, surface, look-at, jaw, variation, air axes and world requirements: each a document and a typed module. |
| [engine/SETUP.md](./engine/SETUP.md) | **Fresh-PC reproduction** — clone → install → run daemon + UI + Tauri (ports, env, assets, suites). |
| [engine/LEARNINGS.md](./engine/LEARNINGS.md) | Banked engine gotchas (build · renderer · daemon · spatial brain · tooling). |
| [engine/EVENT_THROUGHPUT_ARCHITECTURE.md](./engine/EVENT_THROUGHPUT_ARCHITECTURE.md) | Coalescer → PriorityQueue → AvatarChannel, and the persistent CLI pool (subscription-only, never API). |
| [engine/STREAMER_BOT_SETUP.md](./engine/STREAMER_BOT_SETUP.md) | Streamer.bot wiring (the chat-event source). |
| [engine/animations_library.json](./engine/animations_library.json) | The Mixamo clip catalog (1,418 entries) behind the humanoid v1 set. |
| [engine/AVATAR_ARCHITECTURE.md](./engine/AVATAR_ARCHITECTURE.md) | Historical: the avatar runtime design (a three.js lite tier ↔ Unity ultra). |
| [engine/AVATAR_RENDER_QUALITY.md](./engine/AVATAR_RENDER_QUALITY.md) | Historical: the renderer colour and quality punch-list. |

### Voice — `docs/engine/`
| Doc | What it is |
|---|---|
| [engine/VOICE_ARCHITECTURE.md](./engine/VOICE_ARCHITECTURE.md) | The say→VoiceProvider seam, Pocket TTS through the daemon's worker, STT and voice-in, and the tier history. |
| [engine/TTS_RUNTIME_ARCHITECTURE.md](./engine/TTS_RUNTIME_ARCHITECTURE.md) | Non-blocking, streaming TTS runtime. |
| [engine/VOICE_SETUP.md](./engine/VOICE_SETUP.md) | Choosing and saving a persona's voice. |
| [engine/VOICE_TTS_LEARNINGS.md](./engine/VOICE_TTS_LEARNINGS.md) | Playback-side TTS gotchas. |

### Animation — `docs/animation/`
Creature companions (the dragon, the fox) are authored outside this repo and arrive in `library/companions/` only
through `scripts/companion/import-companion.mjs`. The library's layout is in [the animation pillar](./animation/README.md#the-library).

### World — `docs/world/`
| Doc | What it is |
|---|---|
| [world/SCENE_MANIFEST.md](./world/SCENE_MANIFEST.md) | The `scene.json` format (version 2). |
| [world/ARCHITECTURE.md](./world/ARCHITECTURE.md) | World-focused synthesis of the asset contract (the contract wins on conflict). |
| [world/PIPELINE.md](./world/PIPELINE.md) | Blender → glTF world export: flags, baked vertex-colour lighting, axis table, scene.json. |
| [world/AVATAR_ENVIRONMENT.md](./world/AVATAR_ENVIRONMENT.md) | Lighting, atmosphere and shadow options, lite vs ultra. |
| [world/GALLERY.md](./world/GALLERY.md) | The world gallery. |

### Asset folders (`../library/`)
`library/worlds/README.txt` describes the worlds' format (there is no atmospheres folder since the V1 library cut), and
`library/companions/index.json` lists the companions.
