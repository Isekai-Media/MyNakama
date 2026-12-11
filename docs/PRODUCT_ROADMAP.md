# Product roadmap — tiers, phases and hard constraints

> **What this is:** the long-horizon product memory — the tiers each capability ships in, the
> phase ledger, and the constraints every decision carries.
> **Refreshed 2026-10-14.** The phase ledger below was written in 2026-06; its statuses are kept
> as that era's record, and the current direction is the section right under the north star.

---

## 🌟 North star
**"UE5 looks · Unity-grade movement · but ALWAYS low-spec LITE-capable" + dynamic-ability hooks.**
Three render tiers — **LITE** (free, three.js in an OBS Browser Source, no sidecar) / **BALANCED** /
**ULTRA** (paid, Unity sidecar). The avatar co-host must feel **always alive and unpredictable**
across the full streamer lifecycle (starting-soon → lull → hype → raid → BRB → ending). Every hero
feature degrades to a lite path — never block the lite ship.

---

## Where V1 stands now (2026-10)
- **V1 is a giveaway, not a sale:** one creature companion (the baby dragon, a rigged GLB) that a
  stranger can run on a normal laptop, that converses and does tasks; streamers are the target and
  the showcase. V2 is the paid layer (more models and animations, richer memory, add-ons).
- **Order of work:** the chat moderator first (reads, answers and voices chat through Streamer.bot,
  as an opt-in add-on), then the dragon overlay. Security before V1 ships: prompt-injection
  defences and a sandboxed persona CLI, with no extra third-party installs.
- **Built since the ledger below:** the security box for the persona CLI, the Streamer.bot
  handshake, the local Pocket voice (from the shared Voice Library), the chat overlay, the desktop app with its own bundled daemon and
  two installer variants, and creature companions (`library/companions/<family>/<id>/`, one folder
  per companion) whose clips arrive from the authoring pipeline.
- **Still open for V1:** the desktop overlay, personal memory and the onboarding interview; the
  dragon running smoothly on a real stream; the licence for the free tier.

---

## 💰 Monetization tiers (product framing — sells cosmetics + capability, **never tokens**)
| Tier | Engine | Voice | Alert lines | Knobs / extras |
|---|---|---|---|---|
| **FREE** | LITE three.js (OBS Browser Source) | `web-speech` (browser, $0) | **Templated** (`{user}`/`{count}`) | limited voice knobs |
| **PRO** (subscription) | LITE+ | + local (Piper-style) / cloud options | **AI-generated** from a user seed (persistent CLI, NOT API) + Studio "AI response" test button | more voice knobs/tabs |
| **ULTRA** (top sub) | BALANCED/ULTRA Unity sidecar | Grok Voice / ElevenLabs via secure BYO-key module (token-metered) | AI-generated | top fidelity, tear FX, cloth, foot-IK |

All inference is **BYO** (BYO-CLI for chat, BYO-key for cloud voice). This is the whole reason we
undercut metered competitors. See `VOICE_ARCHITECTURE.md` for the seams.

---

## 🧭 Phase ledger (the canonical memory)

Legend: ✅ shipped & engine-passed · 🟢 **current** · ⏸️ queued (gated) · 🔭 release-horizon

> **Status markers below are as of 2026-06-02.** The phase ids (P0–P9, PC, PK, PL, PM) are still
> the names the code comments and older docs use.

### ✅ Phase 0 — Free engine foundation (SHIPPED, merged)
C1 three.js renderer + Avatar Studio + OBS overlay · C2 `/avatar` WS control channel + config +
diagnostics ring · C3 `alert.*` events + daemon avatar-brain (event→intent, cooldowns) · C4 preset
**templated** TTS alerts (free web-speech `say` seam).

### 🟢 Phase 1 — "Always alive & unpredictable" v1 FREE  ·  **STATUS: ENGINE-PASSED, in USER-REVIEW GATE (G0)**
The lite co-host that walks, reacts, emotes, talks, and watches a bird — and **ramps with the room.**
- **Intensity-aware selection** — clips tagged `"level":0..5` in `_variants.json`; engine `pickByIntensity` picks the clip nearest the event's intensity (calm stroll → hype sprint). ✅
- **Reaction intensity loop** — brain maps each alert→0..5 (follow=1, sub=3, raid/host by viewers, cheer/superchat by bits, giftsub by count) → reactions auto-ramp. ✅
- **Ambient/quiet-stream director** — plays `ambient:true` calm fidgets unprompted (fidget/check_nails/look_around/stretch + idle pool) for the lull/BRB lifecycle. ✅
- **Animated props + gaze-follow** — props auto-play embedded glTF clips; `{prop,op:'watch',id}` drives bbox-centre gaze; airborne props pass-through nav. The "avatar watches a bird" beat = PASSED; generalized to ANY animated `.glb`. ✅
- **v1 FREE library (since the V1 library cut, 2026-12-10):** worlds {`obs_stage_facecam`, `obs_stage_stone`}, no atmosphere library (lighting is the engine's built-in presets), no seasons and no test stage; locomotion ladder stroll(1)→walk(2)→run(4); full gesture/reaction set + ambient fidgets; 43 clips, all level-tagged. Everything else tagged ultra/pro **in place.** ✅
- **Engine spine:** lighting/tone/rim/shadow/glow · nav + soft collision · prop carry/physics · procedural blink · alert reaction loop + templated TTS + speaking mouth. ✅

> **Gate G0 → Phase 2 (2026-06):** advance only on the maintainers' explicit v1 sign-off; during the gate,
> background variety and polish only, no scope expansion.

### ⏸️ Phase 2 — Event Throughput Orchestrator (#104) + Data Scientist (#105)  ·  *gated by G0*
The scale + abuse-defense backbone so a 10k-viewer flood can't stress-test the tool. **HARD CONSTRAINT:
subscription-only — persistent interactive CLIs ONLY, NEVER `claude -p`/Agent SDK/any API call.**
- Pipeline: `EventIngress → Coalescer(modulus sliding-window) → PriorityQueue → AvatarChannel`. Pure-JS, single-thread, O(1) hot path, lossless, non-blocking.
- **Coalescer** rate-governs output by a modulus `M` (small≈10, big≈100) → bounded beats regardless of input; milestone specials = free "hype-train level-up." **#105 Data Scientist** auto-tunes `M` from learned tempo + produces a rolling "Stream Summary."
- **CLI pool** (Conversation / AlertResponder / Director / DataScientist / Moderator) — free=1 CLI time-sliced, pro=N parallel. Reactive (templated, instant) vs Cognitive (CLI-generated, queued) split.
- Build order (doc §9): ① Coalescer + milestone specials → ② AvatarChannel arbiter (say-lane + priority-preempt animation-lane) → ③ PriorityQueue + metrics → ④ BehaviorAgent + CliPool → ⑤ token bucket/per-source caps → ⑥ Director role. *Spec: `EVENT_THROUGHPUT_ARCHITECTURE.md`.*

### ⏸️ Phase 3 — Voice provider ladder + PRO alert lines  ·  *gated; #104 CLI pool unblocks PRO lines*
FREE web-speech shipped (C4). Add LOCAL (Piper-style, 2-PC workhorse) + CLOUD/ULTRA (Grok/ElevenLabs)
via the secure BYO-key module (encrypted at rest, single daemon audit point, token-metered). PRO =
AI-generated alert lines from a user seed + Studio "AI response" button. **A new provider must not
touch the brain/renderer/persona** — it's a Settings switch. *Spec: `VOICE_ARCHITECTURE.md`.*

### ⏸️ Phase 4 — Engine polish + asset deepening  *(runs alongside 2–3 once gated)*
- Engine: tear/water FX (pairs FLAG-H) · phoneme lip-sync from TTS timing (FLAG-G) · atmosphere `flicker:true` · disable procedural blink under an authored face clip · nav accel/decel + turn easing · slot-aware prop placement · prop-interaction fidgets.
- Animation: `[FLAG-B]` prop-interaction clips (sit-trio/use/grab/throw + grip pose) · `[FLAG-H]` expression-morph ladders (joy pilot → tears via Engine FX) · keep ≥3 variants + 0→5 ladders + ambient. *(`[FLAG-G]` visemes RESOLVED.)*
- World: `[FLAG-D]` collision/physics hints · `[FLAG-F]` dynamic-ability hooks + slot-aware placement data · more worlds and animated props.

### 🔭 Phase PC — Native Multi-Platform Chat Connector (phase out Streamer.bot)  ·  *HORIZON; after voice (P3) + #104 (P2)*
The plan to drop the **Streamer.bot** hard dependency: Nakama natively reads + sends chat as its OWN bot account across Twitch, Kick & YouTube (multistream). **Research-verified 2026-06** (deep-research, primary sources + adversarial verify; YouTube gap closed against Google docs):
- 🟢 **Twitch — GREEN:** read = EventSub `channel.chat.message` over **WebSocket** (push; docs call WS best for a bot on the end-user's machine); send = Helix `POST /helix/chat/messages`. Separate bot account OK; per-channel one-time `channel:bot` grant or mod. IRC = legacy-but-alive.
- 🟢🟡 **Kick — GREEN→YELLOW:** official **OAuth 2.1+PKCE** Public API; send = `POST /public/v1/chat` (`type:bot`, `chat:write`); read = official **webhook** (needs a public URL/tunnel) OR unofficial **Pusher WS** for a local-only daemon. Youngest API, parts beta, app-verification cap (1k→10k).
- 🟡 **YouTube — YELLOW:** read = **`liveChatMessages.streamList`** (gRPC server-streaming **push** — removes the polling-quota fear); send = `liveChatMessages.insert`. **Send-side quota** (~50 units/write vs 10k/day default) is the real ceiling → quota bump or broadcaster's own project.
- **Architecture:** a `ChatConnector` seam (connect/onMessage(normalized)/send/disconnect) — same pattern as `say→VoiceProvider`; brain unchanged. **Migration not cutover** — keep Streamer.bot as a selectable connector, add native ones alongside, deprecate gradually. Build order **Twitch → Kick → YouTube**.
- **Refuted/avoid:** Twitch send is NOT bot-token-only (broadcaster grant/mod required); Kick reliable send = bot-typed endpoint, not a user-account SDK shortcut.

### 🔭 Phase PK — Personal Knowledge & Memory (a Nakama that learns you)  ·  *HORIZON · PRO; after Data Scientist #105 (P2) + voice-in (P3)*
Nakama **remembers**. The user talks knowledge into the avatar — notes, reminders, their schedule — and it's stored in a local knowledge module (on-device DB + RAG), then recalled fast ("what's coming up?", event details, anything they asked it to keep). The co-host **grows with the user**. *Decided 2026-06-01* — dedicated horizon phase, **PRO-tier**, **personal memory first → viewer memory as sub-arc 2**.
- **Store + RAG seam:** on-device DB (SQLite + vector index / sqlite-vec) with **LOCAL embeddings** (onnx/WASM, free + offline, no BYO-token). One `KnowledgeStore` interface, swappable backend — same pattern as `VoiceProvider` / `ChatConnector`.
- **Capture by conversation:** brain detects "remember this / take a note / add to my schedule" (via P3 push-to-talk) → normalized `KnowledgeItem` → async write; avatar confirms verbally.
- **Recall + PROACTIVE reminders:** on-demand RAG answers + unprompted due-time nudges ("raid block in 1h"), routed through the #104 priority arbiter so they never trample a hot beat.
- **Backbone = Data Scientist (#105):** extraction / summarization / decay-ranking run on the **#104 subscription CLI pool — NEVER an API call**. **Off the hot path** by design so the orchestrator CLI keeps driving animations/events/triggers.
- **Monetization:** FREE lite has no memory → this is a headline **PRO** "true AI" upgrade hook (Phase PM points here). **Sub-arc 2 (later):** viewer memory — remember viewers + their comments (promoted forward from the release horizon; opt-in, local, decay-capped).

### 🔭 Phase PL — "Nakama's Life" (AFK autonomous presence → social)  ·  *HORIZON · future SPRINT `nakama-life`; strictly POST-v1*
A long-range idea, kept as a future phase: **leave for a day → the avatar keeps LIVING and chat still interacts → it takes selfie/POV clips of its life → a separate system OUTSIDE Nakama posts the highlights to socials as "Nakama's Life."** *"Like Twitch Plays but way better"* — viewers shape an autonomous character whose **off-stream life compounds visibility**. Mostly composes shipped features; the only new pieces are a capture-outbox and an external publisher. **PARKED behind the v1-ship sprint — do NOT pull any of this into v1.**
- **Away mode** (engine) — one-click AFK preset: avatar lives in a house scene + still answers chat (the foundation; ~90% composable).
- **Selfie cam** (engine) — avatar phone-cam: 30s selfie/POV clips from inside its world (the footage; LITE via second-camera render target, cinematic in ULTRA).
- **Life capture** (engine) — the bridge: capture the best AFK moments (selfies, funny chat beats, AutoAI highlights) into a local `memories` outbox with caption-seed metadata.
- **Life publisher** (future, **EXTERNAL** repo) — outbox → per-platform edit/caption → post to TikTok/Shorts/IG/X as a Nakama handle; **manual-approve queue first**. Social tokens/APIs stay OUT of the streaming runtime — the only seam is the outbox folder.

### 🔭 Release horizon
ULTRA **Unity sidecar** (C0 de-risk spike → C5 premium renderer → C6 preview/gating/polish)
 · deep long-term **viewer memory** *(→ promoted into Phase PK as its 2nd sub-arc)* · **AutoMod** (AI spam/scam detection + actions).

---

## ⚠️ Hard constraints (carry into every decision)
- **NEVER** `claude -p` / Agent SDK / any API call — bills as API, not the subscription. **Persistent interactive CLIs ONLY.** (Defines #104.)
- Never commit secrets or `.env`. The shipped asset set in `library/` is committed; any local staging folder under `library/` stays out of git.
- **Respect the v1 gate:** no next-phase production until the maintainers sign off.

