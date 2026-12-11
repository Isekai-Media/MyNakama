# Voice / TTS Architecture — the pluggable "say" pipeline

> How the AI co-host **speaks** (alert thank-yous now; full conversational TTS later).
> Designed as **one neutral `say` event + swappable voice providers (sinks)** so the
> free tier "just works" and higher tiers slot in without touching the brain.

## North star
The brain never knows *how* speech is produced — it emits a provider-neutral **`say`**
(text + voice intent). A **VoiceProvider** turns that into audio. Tiers = which provider
is active. Swapping tiers must NOT touch the brain, the renderer's mouth, or the persona
voice lines — only the active provider.

```
alert/event ─▶ AvatarBrain ─▶ say{text, voiceParams} ─▶ [active VoiceProvider] ─▶ audio
                                          │
                                          └─▶ renderer drives the mouth (visemes) in sync
```

## Current architecture (2026-11-03): Pocket TTS from the Voice Library

> Kokoro was retired from Nakama on 2026-11-03; the voice is Pocket TTS from the Voice Library.

- **Where the engines live:** the shared Voice Library (`VOICE_LIBRARY_ROOT`, then `VOICEGEN_HOME`, then
  `%LOCALAPPDATA%\VoiceModels`). The daemon verifies its published `contract/v1` (manifest, hashes) and imports
  the discovery module (`packages/daemon/src/voice/library.ts`). A missing or
  damaged library is a named error that says what is wrong and names the app's own step, "Install voice engine"
  (`VOICE_NOT_INSTALLED_ACTION`), which installs Nakama's own voice stack.
- **Who synthesizes:** the daemon's `VoiceService` (`packages/daemon/src/voice/service.ts`), one supervised worker
  per engine (Pocket for speech, Nemotron for recognition), requests serialized per worker. A voice outside the
  installed Pocket catalog is refused ("Select a voice from the installed Pocket catalog").
- **Who plays:** `PocketVoiceProvider` (`packages/ui/src/avatar/speech/voice.ts`) is the only playback provider. It sends
  `synth {text, voice}` over the voice socket, validates each PCM packet, and plays through `GaplessQueue` into the
  same `voiceOutput` graph, so the jaw's envelope (`voiceEnvelope.ts`, `face/jaw.ts`) hears the dry voice.
- **Which voice:** the persona's stored `avatar.voice.voiceId`, spoken unchanged (`azelma` only when none is stored).
  A failure is the visible "Pocket speech failed: …", never a silent swap. A stored retired id is migrated once to
  `azelma` by the daemon at start (`packages/daemon/src/personas/retiredVoice.ts`), written back and logged.
- **Timing:** each worker cold start is an LT1 load step (`voice.pocket.load`, `voice.nemotron.load`); per-phrase
  latencies go to the hub's `LatencyTracker` under a closed metric list.
- **Setup:** [`VOICE_SETUP.md`](./VOICE_SETUP.md) and [`../voice/README.md`](../voice/README.md).

The tier tables and the dated decision record below are the design history. Where they differ from this section,
this section is how Nakama works.

## The tiers (provider ladder)

| Tier | Provider | Where it runs | Cost | Notes |
|---|---|---|---|---|
| **FREE** (default) | **`web-speech`** | the OBS **overlay** (browser `speechSynthesis`) | $0, no keys, no install | OS built-in voices; OBS captures page audio into the stream. The "just works" path. **← C4 builds this.** |
| **Local / power** | **`local`** (Piper or similar lightweight neural TTS) | daemon or a tiny sidecar on the user's machine | $0 after download | Must stay LIGHT — must not bog down gaming/streaming/avatar render. Better voices than OS, fully offline. (Piper = fast CPU neural TTS; *not* an LLM — TTS model.) |
| **Ultra / top sub** | **`cloud`** (Grok Voice / ElevenLabs / Azure …) | remote API via a **secure key module** | metered (tokens) | Best quality. Needs the Secure API Module (below). Token/usage metering for the subscription. |
| **2-PC workhorse** | `local` (heavy) or `cloud` | the **streaming PC** runs Nakama as the AI workhorse | — | The user's own target setup: ultra engine + high-quality everything on the stream PC. Just a `local` provider pointed at a bigger model. |

The provider is chosen in **Settings** (`voice.provider`, default `web-speech`) and can be
gated by entitlement later. Each provider has its own sub-config (voice name/rate/pitch for
web-speech; model/keys for local/cloud).

## The Secure API Module (for `cloud`, later — NOT in C4)
Cloud providers need API keys (Grok/ElevenLabs). Requirements when we build it:
- Keys stored **encrypted at rest** (OS keychain / DPAPI), never in plaintext config, never logged, never sent to the overlay.
- All cloud calls go through **one daemon-side module** (single audit point, rate/token metering, ret/backoff).
- The overlay only ever receives **audio** (or a `say` for web-speech) — never keys.
- Token usage surfaced for the subscription meter.

## What C4 builds now (FREE path only)
1. **Protocol:** a neutral `say` avatar command — `{ cmd:'say', text, voice?, rate?, pitch?, provider? }` (provider defaults to `web-speech`). Mirrored daemon ⇄ ui.
2. **Overlay `web-speech` sink:** renderer handles `say` → `speechSynthesis.speak` with the chosen OS voice/rate/pitch, and drives a **mouth viseme** (`aa`) while speaking so the mouth isn't frozen (full phoneme lip-sync = the dedicated next phase).
3. **Brain wiring:** after a reaction intent fires, render the persona's preset alert line and send `say` (same cooldown gate — no spam).
4. **Per-persona alert voice lines:** `avatar.voice` + `avatar.alertVoice` (templated `{user}`/`{count}`) with defaults; the active provider + voice params in Settings.
5. **Studio test buttons** + merge.

## Alert lines & customization — by tier
Who writes what the co-host *says* on an alert, and how much voice control the user gets.

| | FREE (lite) | PRO / ULTRA |
|---|---|---|
| **Alert line source** | **Templated** presets (`"Thanks for the follow, {user}!"`) — a small editable set with `{user}`/`{count}` tokens. | **AI-generated, user-seeded.** The user writes a *foundation* message / vibe; a **persistent role-CLI from the pool** (subscription, NOT `claude -p`/API — see EVENT_THROUGHPUT_ARCHITECTURE.md §0) takes the alert + seed and generates a **unique 1–3 sentence** line in the persona's voice. |
| **Voice knobs** | Limited: a small set of OS voices, coarse rate/pitch. | Full: more voices (incl. cloud), fine rate/pitch/style/emphasis, per-emotion voice tweaks — "more knobs & tabs." |
| **Custom voice** | ❌ none | Cloud voice models (Grok/ElevenLabs) via the secure key module; (no *training* a brand-new custom voice in v1). |
| **Rate limiting** | Cooldowns enforced (anti-spam, keeps it free-tier-cheap). | User can raise/remove limits — a hype-train should fire freely (see EVENT_THROUGHPUT_ARCHITECTURE.md). |

**Studio test buttons (architect now, even though only free ships first):** each alert row shows a **"Test (templated)"** button that fires the free preset line. Architect a sibling **"AI response"** button (entitlement-gated, visible/enabled only for pro) that calls the CLI sub-agent path to generate + speak a custom line. Both go through the same `say` seam — only the *text source* differs (template vs CLI sub-agent). So the free button works today and the pro button slots in without re-plumbing.

> The AI-response path depends on the **event→sub-agent dispatch system** — see [`EVENT_THROUGHPUT_ARCHITECTURE.md`](./EVENT_THROUGHPUT_ARCHITECTURE.md). The brain must stay a lean dispatcher; generation happens in spawned workers so a hype-train never blocks reactions.

## Seam rules (so upgrades are clean)
- The **brain** emits `say` only — it must never call a TTS API directly.
- The **renderer** owns the **mouth** (visemes), driven by whatever audio is playing or by the `say` duration — independent of provider.
- A new provider = implement `VoiceProvider.speak(text, voiceParams) → audio/affordance` + register it + expose its config in Settings. No brain/renderer/persona changes.
- Free→paid is a **settings switch**, not a code change.

---

## 🟪 Decision record (2026-06-01) — what still stands

> Kokoro was retired from Nakama on 2026-11-03; the voice is Pocket TTS from the Voice Library.
> The 2026-06 record chose Kokoro-82M running in the overlay page as the free voice, with the Chatterbox GPU sidecar
> and cloud above it. The full text is in git history (`git log -p -- docs/engine/VOICE_ARCHITECTURE.md`). These
> decisions from it still hold:

- **AV-safety drives the runtime** (Nakama ships unsigned): no new unsigned native binary or PyInstaller sidecar in
  the free app. Today that holds because Nakama ships no speech engine at all; the engines live in the shared Voice
  Library, installed and maintained outside Nakama.
- **Resale-safe licenses only** (Apache-2.0 / MIT, or per-voice rights recorded): never Coqui XTTS-v2 (CPML,
  non-commercial) or F5-TTS (CC-BY-NC); Fish Audio self-hosting needs a paid license; audit an engine's phonemizer
  (an espeak-ng GPLv3 fallback taints a bundle) before shipping it.
- **Rights guardrail:** our voice authoring makes our OWN original character voices, or uses licensed and consented data;
  never clones a real voice actor without consent.
- **Low system impact while the rig games and encodes:** heavy live models are a resource-aware PRO opt-in; cloud
  (ultra) takes compute off the rig. Render smoothness beats voice latency.
- **One seam, voices as data:** brain → `say{ text, voiceParams }` → `VoiceProvider` → audio. The brain and renderer
  never change when voices or providers change; adding a voice is data (a catalog voice, a profile or a pack), not code.
- **The free voice is deliberately simple; the upgrade hook is quality:** custom voice packs are the
  premium packs, live heavy models and cloud are the quality tiers.

### 📦 VOICE PACK format — the import contract (the voice authoring pipeline exports it, Nakama imports it)
A **voice pack** is a folder the **voice authoring pipeline exports** and **Nakama imports** (`packages/daemon/src/avatar/voicePacks.ts`).
Candidates are staged outside Nakama; a pack is copied into the library only once it is approved.
```
voices/<id>/
  pack.json        # manifest (below)
  model.onnx       # piper / vits family only
  ref.wav          # chatterbox family: the reference voice (zero-shot clone source)
  preview.wav      # 2–4 s sample for auditioning in Studio + Mission Control
```
```json
{
  "id": "nakama_aurora",
  "name": "Aurora",
  "family": "pocket-tts | chatterbox | piper | vits",
  "gender": "female | male | neutral",
  "tier": "free | pro",
  "sampleRate": 24000,
  "defaults": { "rate": 1.0, "pitch": 0.0 },
  "tags": ["bright", "warm"],
  "engine": "local-onnx",
  "license": { "model": "Apache-2.0", "data": "original-synthetic", "tool": "GPT-SoVITS", "provenance": "…", "rightsCleared": true },
  "preview": "preview.wav",
  "createdBy": "<the authoring tool>",
  "created": "YYYY-MM-DD"
}
```
- The importer dispatches by **`family`** (`VOICE_FAMILIES`); keep this list, `VOICE_FAMILIES`/`KNOWN_ENGINES` and the
  authoring pipeline's `family` list in sync, or new packs hard-reject on import. The **`license` block is MANDATORY** (resale
  provenance + `rightsCleared`).
- **Engine's importer** validates `pack.json`, checks the family's files, runs a technical preview check, and sets
  `engineVerdict` before anything is promoted. Audio quality is the user's call.
- SFX / ambience / stinger packs follow the same idea (a `pack.json` + audio files + `license`), defined when that work starts.
