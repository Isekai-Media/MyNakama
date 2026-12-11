# Event Throughput Architecture — staying lean under a hype train

> How Nakama processes a flood of stream events (subs, cheers, raids, mentions, TTS,
> chat) **without the main CLI ever blocking and without losing a single event**.
> Foundational for C3/C4 and everything after. **STATUS: design / plan — not yet built.**

## 0. HARD CONSTRAINT (read first) — subscription only, no API
Nakama is **bring-your-own-CLI**: it drives the user's **interactive `claude` CLI** (a
long-lived process over a PTY — already how the persona CLI runs). Per Anthropic's
current TOS, **`claude -p` (print/headless) and the Agent/Claude SDK bill as API usage,
NOT the subscription.** Therefore:

> ⛔ **We NEVER use `claude -p`, the Agent SDK, or any direct API call.**
> ✅ **Parallelism = multiple *persistent interactive CLI* processes** (PTY), each a
> long-lived "agent" that stays open and listens for work. Spawning a CLI is expensive
> (cold start + context), so they are **pooled and reused**, never per-event ephemeral.

This is the opposite of the usual "spawn a worker per task" pattern — our workers are
**few, long-lived, and role-specialized**, and the burst is absorbed by **coalescing**,
not by fan-out.

## 1. The two-layer model
```
StreamerBot ─▶ EventBus ─▶ ┌─────────────────────────  ORCHESTRATOR (Node, in-daemon)  ─────────────────────────┐
                           │  EventIngress → Coalescer(modulus/window) → PriorityQueue → Router → AvatarChannel  │
                           │     (pure JS, single-threaded event loop — O(1) hot path, CANNOT block, CANNOT lose)│
                           └───────────────┬───────────────────────────────────────────────┬───────────────────┘
                                  REACTIVE  │ (instant, scripted)                  COGNITIVE │ (slow, LLM)
                                            ▼                                                ▼
                                gesture / flash / TEMPLATED say                   Behavior CLI pool (persistent PTY)
                                  (no CLI — orchestrator only)                    1 (free) … N role-CLIs (pro)
                                                                                  → generated text → AvatarChannel `say`
```
- The **Orchestrator** is the fast, lossless, non-blocking core. It's plain Node on the
  single-threaded event loop — every state mutation is synchronous, so there are **no
  data races**, and ingestion is **O(1)** so it keeps up with any arrival rate.
- The **Behavior CLI pool** is the only slow part, and it's fully **decoupled** from
  ingestion by the queue. It can never stall ingestion or the reactive show.

## 2. REACTIVE vs COGNITIVE (the core split — keep)
| Path | Latency | CLI? | Example | Blocks? |
|---|---|---|---|---|
| **Reactive** | µs–ms | ❌ scripted | gesture + light flash + **templated** TTS | **never** |
| **Cognitive** | seconds | ✅ persistent CLI | **AI-generated** alert line / chat reply / banter | never (queued, off hot path) |

The reactive path is the **AvatarBrain** (built, C3) — it *cannot* block because it never
awaits a CLI. The cognitive path is the **CLI pool fed by the queue**. Free tier ships
reactive-only (templated); cognitive is the pro upgrade.

## 3. The modulus sliding-window coalescer (the rate governor)
**Goal:** the avatar's animation/TTS rate is *bounded by design*, independent of event
volume — so a hype-train can dump 10,000 events and the co-host calmly shows a sane number
of beats. This is what makes the system "uninterruptable": **ingestion is lossless and
O(1); output is rate-capped by coalescing, not by backpressure stalls.**

Per `(kind[, source])` we keep a **sliding window** (X minutes, bucketed) and a **modulus
`M`** = *events per shown animation*:

| Streamer size | `M` | 10 events → | 1000 events → |
|---|---|---|---|
| small | **10** | 1 animation | 100 animations |
| big | **100** | (won't happen) | **10 animations** |

`M` can be **explicit per tier** (your 10 / 100) **or auto-derived** from a target rate:
`M = max(1, ceil(eventsPerMin / TARGET_ANIM_PER_MIN))` — small streamers animate ~every
event; big streamers coalesce hard, animation rate stays ≈ target. **Preferred: auto-M
learned by the Data Scientist role** (§4.1) so it self-tunes to the streamer's real tempo —
no manual small/big knob. Each crossing of a multiple of `M` emits **one** `AnimationIntent`
(+ optional TTS); the in-between events are **counted and acknowledged** (surfaced as "thanks
to all N new followers!") but not individually animated.

**Milestone specials (free wow feature):** crossing big multiples (e.g. every 10th *fired*
beat, or a round raw count like 100/500/1000) emits a **special escalation** animation —
the hype-train "level up." Falls straight out of the modulus design.

> 🛡️ **Abuse / DoS resistance (the 10k-viewer flood case):** a big audience deliberately
> spamming follows/subs to melt the app or farm specials **cannot** — output is bounded by
> `M`, not by input. A flood just *raises* `M` (more coalescing) and the co-host stays calm;
> ingestion is O(1) and lossless, the CLI pool is fixed-size, the say-lane is one-at-a-time.
> Per-source caps stop one account monopolizing. The flood costs the attacker, not us.

> Big-O: increment a bucketed counter + one modulus test = **O(1) per event**.

### 4.1 The Data Scientist role (auto-tuning + Stream Summary) — *queued phase, after C4+merge*
Streamer.bot already delivers **every** message/event/mention. A dedicated long-lived CLI
role **batches that firehose** (every N seconds, NOT per-event) and acts like an analyst:
- **Learns the streamer's tempo** — rolling avg chat msgs/min, follow/sub/cheer rates,
  sentiment, burstiness — and **feeds auto-`M`** to the Coalescer so the rate governor
  self-tunes (a 3-viewer stream and a 10k-viewer stream both feel right with zero config).
- **Builds a rolling "Stream Summary"** (simulating Twitch's new Stream Summary feature):
  a living digest — "hit 50 subs, chat hyped about X, raid from Y at 9:40" — kept as context
  the `Conversation`/`AlertResponder` CLIs reference for richer, situated responses.
- Runs on its own persistent CLI (pro) or time-sliced into the single CLI (free, lighter).
- Output: (a) numeric rates → orchestrator/Coalescer (O(1) to apply); (b) a summary doc →
  shared persona context. Pure batch → never on the event hot path.

## 4. Components (SOLID — one responsibility each)
| Component | Responsibility | Notes |
|---|---|---|
| **`EventIngress`** | normalize EventBus events → `StreamEvent{id,kind,source,user,ts,prio}`; dedup by id | O(1), synchronous, never awaits → **lossless + non-blocking** |
| **`Coalescer`** | per-key sliding-window count + modulus → emit/suppress `AnimationIntent` | §3; O(1); bucketed ring for the window |
| **`PriorityQueue`** | bounded, **bucketed priority lanes** (raid > sub > cheer > mention > chat) | O(1) enqueue/dequeue (finite lanes); overflow → shed lowest lane |
| **`AvatarChannel`** | serialize the avatar's **one body + one mouth**: a strict FIFO **say-lane** + a **priority-preempt animation-lane** | the only writer of avatar commands → kills overlap/interrupt races |
| **`BehaviorAgent`** | wrap ONE persistent interactive CLI (PTY); state `idle\|busy`; assign job → write stdin → parse (🎤 decoder, exists) → return | reused, never per-event; health-checked + restartable |
| **`CliPool`** | hold the BehaviorAgents; **atomic** dequeue+assign to an idle agent by role | free=1 agent; pro=N role agents |
| **`Orchestrator`** | wire it all; own tier config (M, #CLIs, limits); route reactive→AvatarChannel, cognitive→CliPool→AvatarChannel | pure synchronous routing |

**Behavior roles (Open/Closed — add a role without touching the orchestrator):**
`Conversation` (banter/Q&A, deep context, serial) · `AlertResponder` (pro AI alert lines) ·
`Director` (plans an interruptible animation/expression *state-tree* ahead of time — the
postponed "5-min AGI" idea; orchestrator executes + preempts) · `DataScientist` (§4.1 —
batches the firehose, auto-tunes `M`, builds the Stream Summary) · `Moderator` (future AutoMod).
**Free tier:** these collapse into **1 CLI** with forced limits (roles time-sliced). **Pro:**
separate CLIs run the roles in parallel, so a hype-train of alert lines never blocks live
banter — and the 10k-viewer flood case stays safe (the Coalescer caps output regardless).

## 5. Race conditions (single-thread helps; async boundaries are the danger)
Node's single event loop means **synchronous code has no data races** — exploit that: keep
every critical section synchronous (no `await` in the middle).
- **Agent-assignment race** (two jobs grab one idle CLI): dequeue+`setBusy` is **one
  synchronous function** — no await between "is idle?" and "claim it." An `idleSet` makes it O(1).
- **Say-overlap race** (two lines speak at once): the say-lane has a **single in-flight
  token**; the next line speaks only on the prior's `onend`/timeout. One mouth, enforced.
- **Animation interrupt race** (a follow-wave stomps a raid-celebrate): the animation-lane
  is **priority-preemptive** — lower priority yields, never the reverse.
- **Window-counter updates**: synchronous increments → safe by construction.
- **Idempotency**: dedup by event id (chat already does) → re-delivery is a no-op.
- **Stuck CLI**: per-job **timeout** → release the agent (restart if hung); the reactive
  gesture already fired, so nothing user-visible stalls.

## 6. Housekeeping (no leaks, no unbounded growth)
- Window = **bucketed ring** (per-second buckets, fixed length) → decays in O(1), no growth.
- Queue is **bounded**; overflow sheds the lowest lane (coalescing keeps it tiny anyway).
- CLIs are **health-pinged**; hung/dead → restart (the persona lifecycle module exists).
- Jobs release their agent on done/timeout; cooldown/token-bucket state is pruned with the window.
- Metrics into the avatar diagnostics ring: **queue depth, coalesce ratio, agent saturation,
  drops, timeouts** — so we can see a hype-train being absorbed.

## 7. Big-O (per event, hot path)
| Op | Cost |
|---|---|
| ingest + dedup | O(1) |
| coalesce (window + modulus) | O(1) |
| enqueue / dequeue (bucketed lanes) | O(1) |
| assign to idle agent | O(1) (idleSet) |
| **per-event hot path** | **O(1)** |
The system ingests at event-loop speed (~millions/s) and never blocks; the *work* is bounded
by `M` (coalescing) and `#CLIs`, **not** by arrival rate. That's the uninterruptable guarantee.

## 8. Free vs Pro
| | FREE | PRO |
|---|---|---|
| CLIs | **1** (one persona brain, all roles serial) | **N** role-CLIs in parallel |
| Modulus / limits | forced (high M, tight token bucket) | tunable (lower M, relaxed) — still bounded by the say-lane (one mouth) + coalescing |
| Cognitive lines | templated only | AI-generated (user-seeded) per VOICE_ARCHITECTURE.md |
> "Pro = no limits" really means **high limits + coalescing**. The avatar speaks one line at
> a time no matter what; the queue ensures the *best/most-recent* beats win and nothing freezes.

## 9. Maps onto existing modules + build order
Reuse: **EventBus** ✅ · **AvatarBrain** ✅ (becomes the reactive path; add coalescer) ·
**ChatDispatcher** ✅ (its single-PTY busy-lock becomes the `Conversation` BehaviorAgent;
generalize to the `CliPool`) · **CooldownTracker** ✅ (→ token bucket / per-source caps) ·
**PersonaLifecycle** ✅ (→ CLI health/restart) · **`say` seam** ✅ (C4) · **🎤 decoder** ✅
(→ BehaviorAgent output parsing).

**Build order (AFTER C4 free path + merge — free tier needs none of this):**
1. `Coalescer` (modulus/window) + wire into AvatarBrain (reactive rate-cap) + milestone specials.
2. `AvatarChannel` arbiter (say-lane + animation-lane) — fixes overlap/interrupt races; even free benefits.
3. `PriorityQueue` (bucketed lanes, bounded) + metrics in the diagnostics ring.
4. `BehaviorAgent` + `CliPool` (generalize ChatDispatcher's PTY to a pooled, role-tagged, atomically-assigned agent; 1 free / N pro).
5. Token bucket / per-source caps (reuse CooldownTracker); free vs pro from Settings.
6. `Director` role (interruptible animation state-tree) — the autonomous-aliveness phase.

> **For C4 (free) right now:** reactive + **templated** lines need NONE of this. The
> coalescer (step 1) is a small, high-value early add even for free (rate-caps the reactive
> path). The CLI pool is the pro/cognitive build.

## Sources (patterns; the Claude-specific orchestration is adapted to subscription-CLI-only)
- [Node queueing & backpressure](https://medium.com/@2nick2patel2/node-queueing-patterns-backpressure-that-works-581d8b82cd89) · [Backpressure in event-driven architectures](https://www.devx.com/web-development-zone/understanding-backpressure-in-event-driven-architectures/) · [Little's Law & back pressure](https://gist.github.com/rponte/8489a7acf95a3ba61b6d012fd5b90ed3) · [Adaptive worker pool](https://github.com/iyashjayesh/go-adaptive-pool)
