# Nakama Avatar Renderer — Architecture & Integration Spec

> **Historical.** This is the spec of an earlier design (three-vrm lite and a Unity ultra tier), kept for its reasoning. It is not how Nakama is built today: see [the engine pillar](./README.md).

> **Status:** Architecture decision (committed) + integration spec. Author: avatar/Blender research track.
> **Audience:** the engineer implementing the Nakama-side integration. This document does **not** change code — it is the blueprint to build against.
> **Companion track:** the actual `.vrm` model + `.vrma`/glTF animation clips are authored separately (Blender pipeline; see [`../animation/README.md`](../animation/README.md)). This doc defines the *contract* those assets must satisfy.

---

## 0. TL;DR — the decision

Build a **high-fidelity real-time VRM avatar** that lives on-screen during the whole stream (idle, roam, look-at, and **interruptible** event reactions), as:

> **A headless/windowed Unity + UniVRM renderer, bundled as a Nakama Tauri sidecar, outputting a transparent frame to OBS via Spout2 (KlakSpout → Off-World-Live obs-spout2-plugin). Nakama's daemon is the behavior brain; the Unity sidecar is the frame-accurate motion executor. They talk over a dedicated local WebSocket. An in-app `/avatar` Studio page drives + previews it.**

- **Engine: Unity + UniVRM.** Verified best fit for max VRM fidelity; same stack as Warudo/VSeeFace/VNyan; **no per-install Runtime Fee** (cancelled Sept 2024).
- **Runner-up / fallback: Godot 4 + `godot-vrm` (MIT).** Adopt only if Unity's seat-based subscription terms become unacceptable, or shipping the whole engine's source with Nakama becomes a hard requirement.
- **In-app preview: `@pixiv/three-vrm` in the existing WebView2** (cheap, no extra OBS surface) — *not* the live engine.
- **Transport into OBS: Spout2** (zero-copy GPU texture, true alpha, ~0.45 ms/4K, no encode) — far cheaper than NDI on a single game+OBS PC.

**The one external setup step for the streamer:** install the **obs-spout2-plugin** in OBS (a plugin, not a separate app). Fallback with zero plugin: OBS **Game Capture with "Allow Transparency"** of the sidecar window (alpha works but is glitchier at anti-aliased edges).

---

## 1. The real problem: jank is a *blending + behavior* problem, not a clip problem

Pre-rendered clips (or hard-switching between baked animations) look janky because there is no computed in-between — you hard-cut between motions. Every "alive" character solves this the same way, and it's what this architecture must deliver:

1. **Real-time skeletal playback** — the pose at any instant is computed from the rig, never a baked frame.
2. **A blend layer** — cross-fade between animations (~150–400 ms) and **layer additively** (look-at + breathing + blink ride *on top of* whatever the body is doing).
3. **An interruptible behavior layer** — a behavior tree / state machine that can transition out of *anything* gracefully.

The canonical target case — *"avatar is playing with a ball, a follow event fires → it throws the ball from wherever it currently is → runs across the screen → says thanks"* — is a textbook **interruptible behavior tree** where each leaf is a cross-faded animation state plus **foot IK** so contact reads. That is the bar. None of it is exotic; it's standard game-character animation, and Unity provides it out of the box (Mecanim/Playables + Animation Rigging).

> **Fidelity scope note:** "ultrarealistic" here ≠ photoreal (MetaHuman). It means a **stylized VRM mascot that *moves* believably** — smooth interruptible blends, foot planting (no sliding), spring-bone hair/cloth, look-at, micro-motion, good toon (MToon) shading + post. That is ~90% animation-system quality, ~10% shading. (Photoreal would mean abandoning VRM — explicitly *not* the goal; VTuber-style VRM is chosen so streamers can bring existing models.)

---

## 2. Engine evaluation (verified)

Sources are first-party repos/docs; claims below were adversarially verified (deep-research pass, 28 sources, 24/25 claims confirmed 3-0).

| Engine | VRM 1.0/0.x | Cloth | Hair/spring | Shading (MToon+post) | Blend-tree / IK / look-at | Headless + **alpha Spout2** | License/cost | Verdict |
|---|---|---|---|---|---|---|---|---|
| **Unity + UniVRM** | First-party (Consortium ref impl), runtime import | **Magica Cloth** (mature) | Spring bones | URP/HDRP MToon + full post | Mecanim/Playables + Animation Rigging IK + look-at | `runInBackground`; **KlakSpout** w/ `KeepAlpha` ✅ | Subscription; **no Runtime Fee** (cancelled 9/2024) | ✅ **COMMIT** |
| **Godot 4 + godot-vrm** | 1.0 + 0.x import, exports 1.0 | not built-in | spring bones (*"needs optimization"*) | standalone full MToon shader | AnimationTree state machine; IK varies | `--headless`/offscreen ok; **spout-gd** (alpha + Vulkan-vs-GL backend unconfirmed) | **MIT** (zero exposure) | 🥈 Fallback |
| **three.js + @pixiv/three-vrm** | First-party 1.0 + 0.x | **none built-in** | `three-vrm-springbone` ✅ | `three-vrm-materials-mtoon` (+ WebGPU node mat, r167+) | hand-built (AnimationMixer crossfade/additive; IK custom) | runs in WebView2/OBS Browser Source (no Spout needed) | MIT | ▶ **Studio preview only** |
| **Bevy + bevy_vrm** | aims 0.0+1.0 (v0.3.0, ~13% documented) | none documented | `spring_bones` (verlet) | MToon module | **none** documented (separate crates) | true windowless headless, but **CPU readback only, no Spout** | MIT/Apache | ❌ too early |
| **Off-the-shelf (Warudo/VNyan/VSeeFace)** | native | yes (Unity) | yes | yes | yes; external trigger APIs exist | yes (they're the reference) | **redistribution/bundling license = unverified** | ❌ violates "no separate app" |

**Key citations:** UniVRM `github.com/vrm-c/UniVRM` · KlakSpout `github.com/keijiro/KlakSpout` (alpha via `KeepAlpha`; ⚠ open issue #108 = URP packaged-build alpha loss to validate) · Unity Runtime-Fee cancellation `support.unity.com/hc/en-us/articles/30322080156692` · godot-vrm `github.com/V-Sekai/godot-vrm` · spout-gd `github.com/you-win/spout-gd` · three-vrm `github.com/pixiv/three-vrm` · bevy_vrm `docs.rs/bevy_vrm` · obs-spout2-plugin `github.com/Off-World-Live/obs-spout2-plugin`.

**Why not the off-the-shelf VTuber apps:** technically Warudo/VNyan have external trigger APIs + Spout output, so you *could* drive one externally as a fast validation spike. But (a) it reintroduces a **separate app the streamer installs/runs** (against the product vision), and (b) **bundling/redistributing them inside Nakama is a license unknown** (they are apps, not redistributable libraries). Use at most as a throwaway concept-validation, never as the shipped renderer.

---

## 3. System topology

```
        Twitch / YouTube / Kick            (existing)
                  │
                  ▼
        Streamer.bot  ──WS──►  Nakama DAEMON  (Node/Fastify, 127.0.0.1:3737)
                                   │  EventBus: chat.message, reply.*, sb.connection, persona.*
                                   │
                 ┌─────────────────┼───────────────────────────────┐
                 │ existing /ws    │ NEW /avatar (control WS)       │ existing /api
                 ▼                 ▼                                ▼
          UI (React, WebView2)   AVATAR BRAIN (in daemon)      REST (personas, settings…)
          • /avatar Studio        • subscribes to EventBus
          • three-vrm PREVIEW     • maps events → AVATAR INTENTS
          • drives test cmds      • per-persona avatar config
                 │                 │  intents  ▲ telemetry
                 │                 ▼           │
                 │        ┌──────────────────────────────┐
                 └──────► │  UNITY SIDECAR (renderer)      │   (Tauri externalBin,
                          │  • UniVRM runtime model load   │    spawned+supervised by
                          │  • behavior tree / blend trees │    src-tauri/src/sidecar.rs)
                          │  • Magica Cloth + spring bones │
                          │  • foot IK + look-at + MToon   │
                          │  • KlakSpout → Spout2 (alpha)  │
                          └──────────────┬─────────────────┘
                                         │ Spout2 (zero-copy, alpha)
                                         ▼
                          OBS  [obs-spout2-plugin source]  ── transparent ──► over Game/Display Capture
```

**Process model (matches Nakama's existing Phase-9 sidecar plan):** the Unity renderer ships as `binaries/nakama-avatar-x86_64-pc-windows-msvc.exe`, registered as a Tauri `externalBin`, spawned + supervised by the existing `src-tauri/src/sidecar.rs` hook (today a no-op). It runs **windowed-but-hidden/off-screen** (or borderless) with `Application.runInBackground = true` so it keeps rendering while the game holds foreground. **No visible window is required**, and **nothing Blender-like sits in the foreground** — the only consumer of its frames is OBS via Spout2.

---

## 4. Division of responsibility (the "split brain")

Frame-accurate animation **must** live with the renderer; high-level decisions live with the daemon. Do **not** try to run the per-frame state machine across the socket.

**Daemon = INTENT brain (TypeScript, in `packages/daemon`)**
- Subscribes to the existing EventBus (`chat.message`, `reply.working/draft/sent`, `sb.connection`, `persona.state`).
- Translates events → **avatar intents** using the per-persona `avatar` config (§6 mapping table).
- Owns persona identity, mood, cooldowns, and "should the avatar react to this at all" policy.
- Sends intents to the sidecar; receives telemetry (sequence done, arrived, current state).
- Single hub: the **UI Studio sends test intents through the daemon too**, so live and test use one path.

**Unity sidecar = MOTION executor (C#)**
- Owns the **behavior tree + animation state machine + blend trees + foot IK + look-at + cloth/spring physics** — everything frame-accurate.
- Receives an intent like `{cmd:"react", kind:"follow", user:"Alice"}` and executes the *whole* interruptible sequence (throw-in-place → run → thank) with proper cross-fades, reporting completion.
- Knows nothing about Twitch/personas beyond what the intent carries.

This is exactly how game AI separates "decision" from "animation," and it keeps Nakama's logic in TS while the renderer stays a clean, swappable executor (so a future Godot swap changes only the sidecar, not the brain).

---

## 5. Control protocol (daemon ⇄ sidecar)

**New daemon WebSocket endpoint:** `GET /avatar` (bidirectional). The sidecar connects as a **client** on startup (daemon is always up first). Keepalive-pinged like the existing `/ws`. JSON line protocol.

### 5.1 Daemon → sidecar (commands / intents)
```jsonc
// High-level intent — sidecar's behavior tree decides the motion:
{ "v":1, "cmd":"intent", "id":"evt_123", "kind":"follow",
  "user":"Alice", "params":{ "thank":true } }

// Low-level direct controls (used by Studio + by the brain for fine control):
{ "v":1, "cmd":"play",    "clip":"wave",     "blendMs":250, "loop":false, "layer":"base" }
{ "v":1, "cmd":"locomote","to":[0.72,0.40],  "speed":"run" }     // screen-space 0..1
{ "v":1, "cmd":"lookAt",  "target":"cursor" }                    // cursor | camera | none | [x,y]
{ "v":1, "cmd":"express", "name":"joy", "weight":0.8, "ms":200 } // VRM blendshape
{ "v":1, "cmd":"prop",    "op":"spawn", "name":"ball" }
{ "v":1, "cmd":"setIdle", "set":"idle_look" }                    // which idle loop to fall back to
```

### 5.2 Sidecar → daemon (telemetry)
```jsonc
{ "v":1, "evt":"ready", "model":"tovar.vrm" }
{ "v":1, "evt":"state", "base":"walk", "speed":0.6, "pos":[0.7,0.4] }
{ "v":1, "evt":"intentDone", "id":"evt_123" }
{ "v":1, "evt":"preview", "fmt":"jpeg", "data":"<base64>" }   // ONLY while Studio open (see §7)
{ "v":1, "evt":"error", "detail":"clip 'foo' missing" }
```

### 5.3 Event → intent mapping (daemon brain; configurable per persona)

| DaemonEvent (existing) | Default avatar intent | Notes |
|---|---|---|
| `chat.message` (normal) | `glance` toward chat + micro-react | cheap; rate-limited |
| `chat.message` (mentions persona) | `lookAt camera` + attentive idle | leads into reply |
| `reply.working` | `think` pose / hand-to-chin | "I'm composing" |
| `reply.draft` / `reply.sent` | `talk` visemes + gesture | drive mouth while text posts |
| `reply.skipped` | small `shrug` (optional) | personality |
| `sb.connection: connected` | `wave` greeting | stream start vibe |
| **follow / sub / raid** (via Streamer.bot → `sb` custom or a new event) | `react kind:follow|sub|raid` → throw-in-place → run-over → `thank` + `celebrate` | the hero interruptible sequence; **may need a new `alert.*` DaemonEvent** (see §10 open items) |

> The mapping lives in `PersonaConfig.avatar.reactions` so streamers tune it per character without code changes.

---

## 6. `PersonaConfig.avatar` schema (extends the existing `sprite` placeholder)

`packages/daemon/src/personas/types.ts` already reserves `sprite: { enabled: boolean }`. Replace/extend it with an `avatar` block (mirror into `packages/ui/src/api/types.ts`):

```ts
export interface AvatarConfig {
  enabled: boolean;
  modelPath: string;            // absolute or ~/.nakama/avatars/<id>.vrm
  scale?: number;               // default 1.0
  anchor?: 'bottom-left' | 'bottom-center' | 'bottom-right' | 'free';
  roamBounds?: { x0: number; y0: number; x1: number; y1: number }; // screen-space 0..1
  idleSet?: string;             // default idle loop id (e.g. "idle_look")
  lookAt?: 'cursor' | 'camera' | 'none';
  clips?: Record<string, string>;        // logical name -> .vrma/glTF path
  reactions?: Record<string, {           // event kind -> behavior
    intent: string; cooldownMs?: number; enabled?: boolean;
  }>;
  render?: {                              // sidecar render hints / coexistence budget (see §10)
    tier?: 'ultra' | 'balanced' | 'lite'; // default 'balanced'. 'lite' => no Unity sidecar; three-vrm in OBS Browser Source
    fpsCap?: number;          // default 30 (balanced); 60 (ultra)
    onDemandIdle?: boolean;   // default true: drop to ~10-15fps when only idling/breathing, ramp on motion
    resolution?: [number, number]; // default [1920,1080], native overlay size (never 4K)
    priority?: 'belowNormal' | 'normal'; // process priority; default 'belowNormal' so the game always wins
    postFx?: boolean;         // bloom/AO/grade — default false on balanced
    cloth?: boolean;          // Magica Cloth on/off (perf lever) — default false on lite, gated on balanced
  };
}
```

Models + clips live under `~/.nakama/avatars/` (same convention as persona data), served to the sidecar by path (the sidecar reads files directly; no need to stream them over the socket).

---

## 7. Avatar Studio (`/avatar` route) — "test before going live"

A React page (it shipped as the Companion Studio, `packages/ui/src/pages/companions/CompanionStudio.tsx`). Purpose: pose/test reactions and tune the config **without showing chat**.

- **Drives** the sidecar via the daemon (sends §5.1 commands through a new `POST /api/avatar/command` or straight over `/avatar`).
- **Previews** — two options, pick per effort:
  1. **Accurate (recommended):** the sidecar emits low-rate `preview` JPEG frames over `/avatar` **only while the Studio is open** (the brain tells it `previewOn/off`). The Studio paints them to a `<canvas>`. Same render as live = WYSIWYG; near-zero cost when Studio is closed.
  2. **Cheap/independent:** a `three-vrm` preview *inside the WebView2* loads the same `.vrm` for rough posing. No sidecar needed, but shading/cloth won't exactly match the Unity live feed. Good for fast iteration; label it "approximate."
- Lets the streamer fire each reaction, scrub idle variants, set anchor/roam bounds, and save back to `PersonaConfig.avatar`.

> Recommendation: ship **(2)** first (fast, no sidecar dependency) for rough authoring, add **(1)** once the sidecar exists for true preview.

---

## 8. Animation system requirements (what the sidecar must implement)

This is the heart of "not janky." The sidecar must provide:

- **Cross-fade transitions** between every state (Mecanim transitions / `Playables` `AnimationMixerPlayable`), never hard cuts.
- **Additive layers** — breathing, look-at head/eye offset, and blink as **additive** clips on top of the base locomotion/gesture, so the avatar can walk *and* glance *and* breathe simultaneously.
- **Locomotion blendspace** — idle ⇄ walk ⇄ run parameterized by speed, plus turn; **foot IK** (Animation Rigging) so feet plant and don't slide (the #1 realism lever).
- **Look-at** — head + eye aim at cursor/camera (VRM look-at + Animation Rigging multi-aim).
- **Cloth + spring bones** — Magica Cloth for skirt/coat/long hair; VRM spring bones for the rest; both perf-gated by `render.cloth`.
- **Interruptible behavior tree** — any state can be pre-empted; the hero sequence:
  ```
  intent(follow) interrupts play_ball:
    1. crossfade(200ms) play_ball → throw_ball (from current pose)
    2. on release → spawn ball arc; crossfade → run (locomotion)
    3. locomote to target (foot IK, turn blend)
    4. on arrive → crossfade → thank (wave + express joy)
    5. settle → return to idleSet (or resume play_ball)
  → emit intentDone
  ```

Our Blender-authored clips are the **states** this graph cross-fades between (see §9).

---

## 9. Asset pipeline — how the Blender track feeds this (the contract)

The avatar model + motion are authored in the Blender pipeline and delivered as files the sidecar loads. Required deliverables and conventions:

- **Model:** one rigged `.vrm` (VRM 1.0 preferred; 0.x acceptable — UniVRM migrates). MToon materials, spring-bone chains defined (hair/cloth), 58 `Fcl_*` blendshapes intact.
- **Clips** (`.vrma` preferred — UniVRM imports VRM Animation; or glTF), authored to **blend cleanly**:
  - **Locomotion set:** `idle`, `idle_look`, `walk`, `run`, `turn_l`, `turn_r`, `start`, `stop` (designed for a speed blendspace; consistent root/facing).
  - **Idle variations:** `idle_look` (+ more) — start/end near neutral so blends are short.
  - **Gestures:** `wave`, `nod`, `shake`, `point`, `shrug`, `clap`, `bow`, `think`.
  - **Reactions:** `laugh`, `cheer`, `gasp`, `cry`, `facepalm`, `celebrate`.
  - **Expressions:** drive the `Fcl_*` blendshapes (happy/sad/angry/surprised/playful…) as additive face tracks.
  - **Prop interactions:** `dribble`, `throw`, `catch`, `kick`, `sit`, `stand`, `chair_throw`, `lean_shove` (+ the props as glTF).
  - **Additive layers:** `breathe`, `lookoffset` authored as additive clips.
- **Authoring rules (already proven in `BLENDER_GUIDE.md`):** clean loop points; neutral-ish start/end poses for short cross-fades; IK→bake for any contact pose; relaxed-hand default; feet authored for IK (so the sidecar's foot IK has a sane base); export at a consistent frame rate.
- **Naming:** the logical clip names above map 1:1 to `PersonaConfig.avatar.clips`.

> The 32-clip transparent-WebM library already built was **training** to learn VRM rigging/posing/IK in Blender; the *production* deliverable for this engine is the **`.vrm` + `.vrma` clip set** above. The motion design carries over directly.

---

## 10. Coexistence & performance budget (single game + OBS PC) — **critical**

This is the make-or-break non-functional requirement: the avatar must **not** cause game stutter or hurt the stream. A Unity runtime is **not free by default** (a naive build spins a CPU core and contends for GPU), so this must be engineered, not assumed.

**Existence proof:** VSeeFace, Warudo, and VNyan are all Unity + UniVRM and are run by huge numbers of VTubers *simultaneously with a game + OBS on a single PC*. So a well-tuned Unity VRM renderer coexisting is proven at scale — the risk is tuning discipline, not feasibility.

**The real risk = GPU frame-time *contention*, not average GPU%.** One toon character (~30k tris, one light, no shadows) is a rounding error in raw load, but a second renderer interleaving on the GPU can add *variance* to the game's frame times (hurting 1%-low FPS / micro-stutter). Engineer against variance, and measure it.

**Mandatory mitigations (Unity sidecar):**
- **Cap hard:** `Application.targetFrameRate = 30`, `QualitySettings.vSyncCount = 0` (don't spin; don't couple to the display).
- **On-demand rendering when idle:** `OnDemandRendering.renderFrameInterval` → ~10–15 fps while only breathing, ramp to target only during active motion/reactions (`render.onDemandIdle`). Biggest idle saver.
- **Below-normal process priority** (`render.priority`), optional CPU affinity off the game's cores — the Tauri shell sets this when spawning the sidecar so the OS always lets the game/OBS win.
- **GPU diet:** native overlay resolution only (never 4K), **no real-time shadows**, simple lighting, cheap/no post, MSAA off, **URP not HDRP**, cloth/spring perf-gated.
- **Spout2 zero-copy** (no encode, ~0.45 ms/4K@60, true alpha) → OBS ingest of the avatar is ~free. **Never NDI on a single PC** (CPU encode/decode tax).
- **`Application.runInBackground = true`**, render **hidden/off-screen**; **pause to near-zero when the avatar is toggled off**. Avoid per-frame allocations (no GC hitches).
- **Daemon brain is ~free** (event handling + a behavior tick); the sidecar is the only meaningful GPU consumer.

**Fidelity/footprint tiers (`render.tier`) — the safety net:** make the engine itself a dial so a frame-sensitive streamer can always back off.

| Tier | Engine | Footprint | For |
|---|---|---|---|
| **ultra** | Unity sidecar, full cloth + post, 60fps | highest | GPU headroom / 2-PC |
| **balanced** *(default)* | Unity sidecar, 30fps + on-demand idle, cloth gated, no post | low | typical single PC |
| **lite** | **three-vrm in an OBS Browser Source — NO Unity sidecar process** | minimal | low-end / competitive |

> **The `lite` tier reuses the three-vrm Studio-preview renderer** (§7), running *inside OBS's existing Browser Source* — no extra process, lightest possible — trading cloth/AAA-IK for a near-zero footprint. Worst case for a frame-sensitive streamer is "switch to lite," and the avatar essentially costs nothing. This makes the engine choice a graceful slider rather than a gamble, and is the direct answer to "don't cause problems on a single PC."

**Gate before committing build effort:** the **footprint/contention benchmark** (open item §13) — measure the game's **1%-low FPS with the avatar Balanced vs. off** on representative hardware (incl. a low-end target). If Balanced still hurts a weak PC, `lite` is the fallback. (A 2-PC streamer eliminates the concern entirely: render on the second machine, NDI across, zero contention.)

---

## 11. Licensing & risks (read before committing build effort)

- **Unity:** Runtime Fee **cancelled** (Sept 12 2024; confirmed in force Apr 2026). Only standard **seat-based** terms apply: **Personal** (free, under the raised ~$200K revenue/funding cap) or **Pro** (~$2,200/seat/yr). Shipping a Unity-built renderer inside the Nakama installer is fine re: per-install fees, **but the developer/seat must satisfy subscription terms** → *re-verify current Personal eligibility thresholds before release.*
- **KlakSpout issue #108:** alpha can be lost in **URP packaged builds** (works in Editor). **Validation spike required** in a real SEA/`externalBin`-style build before committing; confirm URP "Texture" capture method + premultiplied-alpha config (or use HDRP alpha output).
- **obs-spout2-plugin dependency:** the streamer must install it once (documented like `STREAMER_BOT_SETUP.md`). Fallback: OBS **Game Capture + Allow Transparency** of the hidden sidecar window (no plugin; alpha glitchier at AA edges).
- **Godot fallback conditions:** adopt if Unity terms change, or if shipping the whole engine's source with Nakama becomes mandatory. Open risks to clear first: does **spout-gd pass true alpha**, and does Godot 4 need the **GL Compatibility** renderer (Spout shares GL textures; Godot defaults to Vulkan)? godot-vrm spring bones are flagged *"needs optimization."*
- **Cloth quality** was not directly benchmarked across engines (Unity's edge is inferred from Warudo/VSeeFace/VNyan being Unity-based) — validate Magica Cloth on the real model.

---

## 12. Phased roadmap (suggested, for the implementing agent)

1. **Spike (de-risk):** tiny Unity+UniVRM project → load a `.vrm`, idle + one cross-faded gesture, KlakSpout → OBS via obs-spout2-plugin, **confirm alpha in a packaged build** (kills issue #108 risk). Benchmark footprint alongside a game.
2. **Control channel:** add daemon `GET /avatar` WS + `POST /api/avatar/command`; sidecar connects, handles `play/lookAt/express`; report `ready/state`.
3. **Sidecar bundling:** Unity build as `externalBin`; wire `src-tauri/src/sidecar.rs` to spawn/supervise (extends the existing Phase-9 daemon-sidecar plan); hidden window + `runInBackground`.
4. **Config + Studio:** add `PersonaConfig.avatar`; build `/avatar` Studio (three-vrm rough preview first), wire test commands.
5. **Behavior brain:** daemon maps EventBus → intents (§5.3); sidecar behavior tree implements locomotion blendspace + foot IK + the hero interruptible sequence.
6. **Reactions + polish:** load the full Blender clip set; cloth/spring tuning; accurate Studio preview (sidecar JPEG frames); per-persona reaction tuning.

## 13. Open items to resolve (from the research caveats)
- Add a dedicated **`alert.*` DaemonEvent** (follow/sub/raid) or standardize how Streamer.bot alerts reach the bus (today only `chat.message`/`reply.*`/`sb.connection` exist) — the hero reactions depend on it.
- Validate **KlakSpout URP alpha** in a packaged build (issue #108).
- **Benchmark** 1080p footprint (cloth+spring+MToon+post) alongside a running game.
- Decide Studio preview path (sidecar JPEG stream vs in-WebView2 three-vrm).
- If Unity terms are a concern, run the **Godot spout-gd alpha + renderer-backend** spike before committing.

---

### Appendix: why this fits Nakama specifically
- **Sidecar pattern already scaffolded** (`src-tauri/src/sidecar.rs` no-op + Phase-9 `externalBin` plan) → the avatar renderer is a natural second sidecar, not a new concept.
- **Daemon is already the central hub** (`/ws` broadcast + `/api`) → adding `/avatar` + an intent brain is idiomatic.
- **`PersonaConfig.sprite:{enabled}`** placeholder → becomes `avatar`.
- **React Router v7** → `/avatar` Studio drops in cleanly.
- **CSP is `null`** in `tauri.conf.json` → WebGL/three-vrm preview in the WebView2 has no CSP friction.
- **Windows/WebView2 only** → matches Spout2 (Windows-only) and Unity Windows builds.
