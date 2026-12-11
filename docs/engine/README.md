# Companion engine

## What it does
The engine makes the companion feel alive. It draws the companion with three.js and moves it on its own, in two
places:
- the transparent desktop window;
- an OBS browser source.

It wanders, rests, naps, reacts to alerts, looks at things, flies if its species can, and steps aside when a
fullscreen app has the screen. It plays the commands the [brain](../brain/README.md) sends, and only those the
companion can actually do right now.

## Main parts and how they talk
- **The `/avatar` socket.** The daemon and each renderer talk over one JSON-line command protocol. The commands are
  intent, say, scene and atmosphere (`daemon/src/avatar/types.ts` ↔ `ui/src/api/avatar.ts`). The hub
  (`daemon/src/avatar/hub.ts`) knows each renderer's source: the studio preview, an OBS source, or the desktop
  presenter.
- **One body, one mouth** (`daemon/src/avatar/avatarChannel.ts`). This is the single writer of commands. Its say
  lane plays one line at a time. Its animation lane lets a higher-priority beat preempt the current one. Bursts of
  events are coalesced first (`coalescer.ts`, `avatarOrchestrator.ts`). Alerts map to reaction intents in
  `daemon/src/avatar/brain.ts`, by rules with no model.
- **What the brain may ask for** (`daemon/src/avatar/body.ts`, `contracts/src/body.ts`). The renderer reports its
  move registry: every action and place it can play now. The Brain's prompt lists only those.
- **The renderer** (`ui/src/avatar/renderer/renderer.ts`) is a thin adapter over pure, testable modules:
  - the **state machine** (`avatar/companion/machine.ts`, played by `actor.ts` and `animator.ts`): base loop,
    fidgets, walks, flight, interrupts;
  - the **navigator** (`avatar/navigator/`): walk, step, drop and fly routes over the stage's surfaces. A flight
    stops within 1 cm (`AIR_AIM_TOL_M`, `avatar/companion/v2/air.ts`) of the point it was aimed at, a re-aim
    mid-cruise included; the speed it still carries eases out up to that point and never past it. Landing points
    are also kept `LAND_EDGE_INSET_M` inside a perch's ends (`avatar/stage/v2/v2Marks.ts`) as a second guard;
  - the **director** (`avatar/director/`): the day's mood and rhythm on a slow tick, naps, and the choreographer's
    scripts;
  - **gaze, face and life** (`avatar/gaze/`, `avatar/face/`, `avatar/life/`);
  - the **frame governor** (`avatar/governor/`): draws on demand, so an idle companion costs little.
- **Stage and presenters** (`ui/src/avatar/stage/`). A presenter says where the engine is shown: its size, its
  edges, its depth. Presenters never move the companion; the stage view does.
  - The desktop presenter follows the shell's display and cursor feed (`src-tauri/src/presenter.rs`,
    `desktop_feed.rs`).
  - The OBS presenter reads the overlay's part of the scene. See [stream](../stream/README.md).
- **Daemon-side life** (`daemon/src/brain/agents/`), which uses no model:
  - presence: is someone at the keys, and what kind of app is in front;
  - game hush;
  - the choreographer's behaviour scripts.

## Where the code lives
`packages/ui/src/avatar/` (renderer, companion, navigator, director, stage, contracts), `packages/daemon/src/avatar/`,
`packages/daemon/src/brain/agents/`, `packages/contracts/src/{avatar,body,companion,species}.ts`.

## How it is tested
The pure modules are unit-tested headlessly, with no WebGL. `renderer.*.test.ts` drives the renderer by behaviour.
Each engine contract under [contracts/](./contracts/README.md) is both a document and a typed module, and a test
fails if the two differ.

## Deeper docs
- [contracts/](./contracts/README.md): stage, surface, look-at, jaw, variation and world requirements.
- [ARCHITECTURE.md](./ARCHITECTURE.md) § 0: the three processes and the seams.
- [EVENT_THROUGHPUT_ARCHITECTURE.md](./EVENT_THROUGHPUT_ARCHITECTURE.md), [SETUP.md](./SETUP.md),
  [LEARNINGS.md](./LEARNINGS.md).
- [../ENGINE_ASSET_CONTRACT.md](../ENGINE_ASSET_CONTRACT.md): what an asset must be for the engine to drive it.

## Keep this page true
A change to how this pillar works updates this page in the same branch.
