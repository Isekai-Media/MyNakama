# Animation

## What it does
Animation is the companion's body and its moves: the model, the clips it plays, and the data that tells the engine
how to use them. Nakama V1 ships two creature companions, the Dragon and the Fox: GLB models, each with its own clip
set, listed in `library/companions/index.json`.

VRM is not in V1: the humanoid avatar, its `.vrma` clips and the code that played them left Nakama on 2026-12-07.

Companions are authored in separate tools outside this repo. They reach Nakama only through the import, never by
hand-copying.

## The library
`library/` at the repo root is the shipped library; the installer bundles it and the daemon reads it
(`NAKAMA_LIBRARY` first, then a `library/` found walking up from the daemon, then the user root):
- `companions/<family>/<id>/`: one companion each, `companion.json` and the files it names
  (`winged-quadruped/dragon`, `ground-quadruped/fox`), with `family.json` per family and `index.json` listing them all.
- `worlds/<id>/`, `props/<id>/`: the stage (no `atmospheres/` since the V1 library cut; lighting is the built-in presets).

The user root is `~/.nakama/library`, with the same layout. Nothing reads it for companions yet; a companion
import will fill it. When an id is in both, **the shipped copy wins on an id clash**. A saved id from before the move
(`dragon-upgraded`, `darkfox`) reads as its new one through the one map in `contracts/src/companionIds.ts`;
the user's own files on disk are never rewritten.

## Main parts and how they talk
- **The companion manifest** (`companion.json`, manifest 2, typed in `contracts/src/companion.ts`). It names the
  companion's family, skeleton, models and clips. It also holds the companion's behaviour data:
  - locomotion, transitions and alert reactions;
  - look-at and face;
  - energies and moods;
  - whether it can fly;
  - the clips the brain may name.

  The engine reads it once per load (`ui/src/avatar/companion/package/creaturePackage.ts`, `manifestV2.ts`).
- **The import** (`scripts/companion/import-companion.mjs`). It copies one companion into `library/companions/`, taking only the
  runtime files its manifest names. A packaged companion (`.companion.zip`) is checked file by file against its own
  list of sizes and SHA-256 sums before anything is laid out (`scripts/companion/companion-package.mjs`).
- **Into the engine.** The actor binds the clips to the model, and the animator is the one mixer
  (`ui/src/avatar/companion/actor.ts`, `animator.ts`). The clips' timing, seams and variation follow the engine
  contracts, which the [engine](../engine/README.md) owns:
  - [VARIATION](../engine/contracts/VARIATION.md);
  - [LOOK_AT](../engine/contracts/LOOK_AT.md);
  - [JAW](../engine/contracts/JAW.md).
- **What the brain can ask for** comes from the manifest's `brain` clips and the stage, built into the spellbook
  (`daemon/src/brain/spellbook.ts`). A clip the manifest does not offer cannot be asked for.
- **Into the installer.** `scripts/build/bundleCompanions.mjs` makes sure every bundled companion ships with its model.

## Where the code lives
`library/companions/`; `scripts/companion/import-companion.mjs`, `scripts/companion/companion-package.mjs`,
`scripts/build/bundleCompanions.mjs`; `packages/ui/src/avatar/companion/`; `packages/contracts/src/{companion,species}.ts`.

## How it is tested
`scripts/*.test.mjs` cover the import, the package check and the bundle. The `ui/src/avatar/companion/*.test.ts`
suites cover the package reader, the animator, the state machine and flight. Each engine contract has a test that pins
its document to its module. Whether a move looks right is a visual check.

## Deeper docs
- [../ENGINE_ASSET_CONTRACT.md](../ENGINE_ASSET_CONTRACT.md).

## Keep this page true
A change to how this pillar works updates this page in the same branch.
