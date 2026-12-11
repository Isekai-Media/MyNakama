# Engine — banked learnings & gotchas

> Hard-won gotchas (renderer · daemon · build · spatial brain · tooling), migrated
> into the git repo so they survive a fresh clone. **Voice-specific** learnings live in
> [`VOICE_TTS_LEARNINGS.md`](./VOICE_TTS_LEARNINGS.md). Add to this as you hit new ones.

## Build / TypeScript
- **`noUncheckedIndexedAccess` is ON** (`packages/ui/tsconfig.json`). Vitest (esbuild) runs fine, but
  `tsc --noEmit` (typecheck + the build step) **fails on `arr[i].prop`** — use `arr[i]!` in tests.
  **Runtime-green ≠ typecheck-green** → always run `pnpm typecheck`, not just the tests.
- **Local UI imports MUST carry the `.ts` extension** (`allowImportingTsExtensions` + `moduleResolution:
  bundler`): `import … from './nav.ts'`, not `'./nav'`.
- Adding an **`AvatarCommand`** = update **3 spots in sync**: the UI api union (`ui/src/api/avatar.ts`),
  the daemon `Cmd*` interface **+ the union** (`daemon/src/avatar/types.ts`), and the renderer
  `handleCommand` switch. Miss one and it silently no-ops or fails to type.
- Kokoro was retired from Nakama on 2026-11-03; the voice is Pocket TTS from the Voice Library. The two lessons below are from its in-page runtime:
- The big **Vite chunk-size warning** (kokoro / onnxruntime-web WASM ~21 MB; `atmospheres` ~830 KB) was
  **expected** — three + onnx are large. Not a regression; don't "fix" it by code-splitting blindly.
- **`kokoro-js`** statically imported code-split onnxruntime-web WASM (heavy, Vite-`optimizeDeps`-sensitive).
  Adding a dep that heavy is a **paired session** — don't risk the user's live `pnpm dev` with it unattended.

## Renderer (three.js)
- **`TransformControls` in three r169+ is NOT an `Object3D`** — add `control.getHelper()` to the scene,
  not the control itself. (Bit us in the clip studio too.)
- **`modelYaw` is applied by direct assignment** (`rotation.y = modelYaw`, no easing) — a
  turn-to-camera **snaps** unless you ease it yourself (`attention.ts` `stepTowardAngle`, guarded on
  `navState !== 'walking'` so it never fights the walk-facing `atan2`).
- **Locomotion is engine-driven:** clips play **in-place**; the renderer translates the root at
  `navSpeed = 0.9 + 0.5 × intensity` (~0.9–3.4 m/s). Foot-skate is a clip-cadence-vs-speed mismatch —
  declare `groundSpeed`/`stride` in `_variants.json` (see the root asset contract §2.2).
- **Camera:** `PerspectiveCamera(28° vFOV)`, `camMaxDist = 40`. The 16:9 wide-room framing math lives in
  the pure `framing.ts` (`roomFraming()`); the engine already honors a `scene.json camera.radius` up to 40 m.
- **Collision = tangential SLIDE then depenetrate** (`nav.ts`): strip the inward component of the step so
  the body glides around furniture; a radial-only push-out stalls. Prop *seats* sit **inside** the
  footprint → reach them via `goToProp` (which footprint-ignores that one prop), never a plain `walkTo`.
- **Event-preemption is free via the idle-gate:** `ambientTick` only fires from the **idle base state**,
  so a reaction/say clip already pauses the wander/AutoAI director. The fourth-wall break adds a timed
  `attentionUntil` only to cover the **post-clip beat** so it doesn't roam off the instant the clip ends.
- **Studio command toggles** = a local `useState` mirror + a checkbox that both `setState` and
  `fire({cmd,…})` — match the existing shadows/ground-glow markup; the command must already be in the union.

## Voice / animation timing
- **Never fire a lifecycle callback "optimistically" to mask event lag** — downstream consumers
  (mouth, deferred reaction, caption) build on it as truth, so the lie becomes a visible sync bug
  (anim leading audio by the browser's voice warm-up). Gate on the **real** event (`u.onstart`,
  first PCM chunk, buffer start) with a **once-guard**, and treat "the event never came" as an
  explicit **failure path** (degrade beat / dead-man ceiling) — never a mid-flight clock.
- **Fallback timers must key on FAILURE, not slowness.** A 2.5 s timer "in case the voice never
  starts" fires mid-synthesis on a ~3 s TTS. Fire the fallback when failure is *known* (promise
  resolved/rejected with no start = end-without-start) + keep only a generous dead-man ceiling
  (~10 s) for true hangs.
- **Guard cross-async pending-state fires twice:** a took-over token (a newer say owns the mouth)
  AND a this-instance-started flag (`reportedAudio`) — otherwise a resolve/reject handler from an
  OLD say can steal/fire a NEWER alert's pending reaction.

## Chat → CLI security
- **Untrusted internet text → a tool-capable CLI is the app's highest-severity surface.** Chat
  messages + display names are attacker-controlled; the persona CLI can hold file/bash tools.
  The daemon never executes CLI output, so the ONLY path to harm is the CLI using a tool while
  replying — the load-bearing fix is *removing the CLI's tools*, not prompt wording.
- **Layer the defense; know which layer is load-bearing.** Input sanitization + prompt hardening
  + a tripwire reduce/frame what reaches the model (CLI-agnostic, always apply), but the
  guarantee is the tool-lockdown (`ensureCliGuard` → a deny-all `.claude/settings.json`). Don't
  mistake "told not to" (prompt) for "unable to" (no tools).
- **Never clobber a user's config.** A Nakama-managed file carries a sentinel key; if a
  user-authored `.claude/settings.json` exists we warn + leave it. Auto-writing config into a
  user's dir must be reversible + non-destructive by construction.
- **Sanitize EVERY attacker-controlled field, not just the message** — display names carry
  marker-spoofing / injection scaffolding too.
- **The Bash tool blocks commands with raw control bytes** (hidden in the approval dialog). When
  code needs a control-char regex, write it with `\uXXXX` escapes via a helper script file, never
  literal bytes — same for test fixtures.
- **Built-in tool denial ≠ MCP denial.** A `claude` persona inherits the user's ACCOUNT-LEVEL MCP
  servers (system-control, DB-write…) — the settings deny list never touches them. Sandboxing must
  enumerate EVERY capability channel: built-in tools, MCP servers, permission flags, hooks.
  Safe mode closes MCP with `--strict-mcp-config` + strips permission-granting flags at spawn.
- **After a failed write to a security-critical file, RE-READ it.** A modified-since-read error
  left the WEAK draft of the tripwire live while its tests passed (the tests only overlapped the
  intended behavior) — caught only by an adversarial re-read. Review guardrails as the attacker.

## CLI pool / manager pattern (c-queue-pool)
- **Queue/chain claims must be SYNCHRONOUS critical sections** — no `await` between "look
  up the runner" and "extend its chain." An async lookup before the claim let a second
  `submit` claim the chain first and interleave two prompts into one PTY (caught by the
  pool's own serialization test). Do the async work (spawn/boot) INSIDE the serialized
  chain. Same law as `AvatarChannel.submit` — it has now bitten twice; design for it first.
- **Per-role isolation = separate process + separate queue.** Serializing per role (not
  globally) is what makes "a slow data digest can never delay a conversation" true by
  construction — don't share a lock across roles, share NOTHING but the registry.
- **Schedules skip empty ticks** (`buildPrompt → null`): a dead hour burns zero tokens and
  never spawns the CLI. Recurring LLM work should always have a cheap "is there anything
  to do?" gate in code before the prompt is built.
- **Fake-module factory seam** (`createModule` dep) makes a PTY-spawning orchestrator
  fully unit-testable — the pool's serialization/timeout/schedule logic runs headless in
  ms. Any process-owning class should take its process factory as an injectable dep.

## Conversation / say-queue
- **Arbitrate at the single point every message already flows through** (`hub.send`) — the say
  FIFO landed with ZERO call-site changes (brain/routes untouched). The channel's writer is the
  hub's raw `broadcast`; `send` routes says through the channel, everything else passes through.
- **Multi-renderer completion must be ID-matched.** Studio preview + OBS overlay both receive a
  broadcast say; two `sayDone` echoes for one line would advance the FIFO twice and cut the next
  line short. Echo the `sayId`, and `notifyDone` ignores an id that isn't the active item.
- **Serialize PTY turns with a promise chain that catches per-turn failures** —
  `chain = run.catch(() => undefined)` — or one bad turn wedges the conversation queue forever.
- **Mic echo-suppression: drop STT results, don't stop the recognizer.** From turn-send until the
  reply's estimated playback end, results are ignored; stopping/restarting browser recognition is
  flaky and slow. Continuous mode auto-ends in browsers — always auto-restart while the mic is on.
- **Two CLIs per persona, one job each:** the main CLI = audience (chat/alerts, always
  prioritized); `<id>.convo` = spoken conversation. A second `PersonaModule` with a derived id +
  the persona's own cwd reuses the whole spawn/decoder/lifecycle machinery and the same CLAUDE.md
  personality, with its own transcript.

## Daemon
- **The pro voice sidecar has no CORS** → the browser can't fetch it directly. **Proxy pro audio through the
  daemon** (`POST /api/voice/say`); the `SidecarVoiceProvider` talks to daemon URLs, not the sidecar.
- **`tsx watch` reloads the daemon on save**; Vite HMRs the UI. But a new daemon **route** only exists
  after the daemon reloads — if a fresh route 404s, restart `pnpm dev`.
- **Empty/malformed JSON bodies:** harden routes to treat an empty body as `{}` and honor a 4xx
  `statusCode` (so a malformed request is a 400, not a 500).

## Spatial-brain pattern (nav / props / wander / autoai / framing / attention)
- **Extract decision logic into PURE modules** (no three.js/DOM, **injectable RNG**) so it's
  unit-testable headlessly — the renderer is a thin adapter. The RNG is the key: tests pass a stub,
  the renderer passes `Math.random`.
- **Scheduler must never FREEZE:** if every activity is on cooldown, **relax** the cooldown filter and
  still pick one (`autoai.ts` `pickActivity`). A naive off-cooldown filter empties the pool → the avatar stalls.
- **Graceful-degrade on absent metadata:** every spatial feature reproduces the **prior behavior** when
  its metadata is missing (no world has `propSlots`/explicit `collision` yet → **zero regression today**,
  it lights up as assets arrive). Foundation features should ship *dark* and turn on with the data.
- **`PropItem` (renderer) vs `ScenePropItem` (api) are DUCK-TYPED**, not a shared import — adding an
  optional field to one flows through with no mapping. Keep their shapes in sync.

## Tooling (the clip studio, parity)
- **Pin the SAME `three` version** in any authoring tool as the renderer, so an authored pose imports **1:1**
  (no material or normalization surprises) — that's the whole point of a parity tool.
- **Pose editors keep the raw rig** (no skeleton merging), so every bone stays manipulable.

## Ops / safety
- **NEVER kill the user's `pnpm dev`** (ports 1421 + 3737). Only ever kill **my own** smoke-test daemon
  PIDs; never blanket-kill node.
- **Verify, then claim.** Every "done" in this repo = typecheck + the relevant test suite + a build, green —
  not "it should work."
