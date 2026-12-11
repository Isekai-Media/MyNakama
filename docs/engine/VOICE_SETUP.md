# 🎙️ Voice setup — Pocket TTS from the Voice Library

A user runbook for the avatar's voice. Everything sits behind ONE stable
`say → VoiceProvider` seam, so the brain and the renderer never change when the voice does.
Design: [`VOICE_ARCHITECTURE.md`](./VOICE_ARCHITECTURE.md); install, sources and
defaults: [`../voice/README.md`](../voice/README.md); bot replies: [`../stream/README.md`](../stream/README.md); gotchas: [`VOICE_TTS_LEARNINGS.md`](./VOICE_TTS_LEARNINGS.md).

All controls are in **Avatar Studio → the "Voice" panel** (right side) unless noted.

---

## 1. What has to exist first: the shared Voice Library

Nakama speaks with **Pocket TTS** and listens with **Nemotron**, both pulled from the machine's
shared Voice Library (`VOICE_LIBRARY_ROOT`, then `VOICEGEN_HOME`, then `%LOCALAPPDATA%\VoiceModels`).
The daemon verifies the library's published `contract/v1` and runs one supervised worker per engine.
If the library is missing or damaged, the daemon's error says what is wrong and names the app's own step:
"The voice engine is not installed; use Install voice engine". That button installs Nakama's own voice stack.

## 2. Pick and save a voice

| Step | Where | What you get |
|---|---|---|
| **Voice** | Voice panel → **Model & voice** → Model **`Pocket TTS`** → **Voice** | The installed catalog: the native Pocket voices plus the custom profiles (`voice_*`). The panel shows the persona's stored voice selected. A stored voice the library lacks shows as "(not installed)" and fails visibly when spoken; nothing swaps it for another voice. |
| **Speak sample** | Voice panel → **Preview (hear it)** → **Speak sample** | The line spoken locally in the Studio (never leaked to the live overlay). |
| **Save voice** | Voice panel → **Save voice** | Writes the voice to the persona, so the OBS overlay speaks with it. Default for a persona with no stored voice: `azelma`. |
| **Dials** | Voice panel → **Dials** | Playback rate (Web Audio rate; pitch moves with it) and volume. |
| **Effects** | Voice panel → **Effects** | Voice-FX presets layered on the Pocket voice; the jaw follows the dry signal. |
| **Alerts + mention** | Voice panel → **Preview (hear it)** | The avatar reacts and speaks the templated line through the real daemon brain path. |
| **Push-to-talk** | Voice panel → **Listen (push-to-talk)** | Your speech recognized by Nemotron; only the conversation CLI receives transcripts. |
| **Tier dev-toggle** | **Settings → Voice & tier** | Force Lite/Pro/Ultra (or Auto) without a purchase, to test gating. |

A persona saved with a retired voice id (from the engine Nakama used before 2026-11-03) is migrated once,
by the daemon when it starts, to `azelma`, and the change is written to the persona's settings and logged.

## 3. When it fails

- **"Pocket speech failed: …"** in the Studio: the daemon's message follows. Most often the library is
  not published or not ready, or the stored voice is not in the installed catalog (pick one and Save).
- **No audio but no error:** check OBS is capturing the overlay's page audio; the Studio and the overlay
  play separately.

## 4. What's verified vs. what needs your ears

- **Headless-verified:** the seam, packet validation, the persona voice migration, the panel's
  selection of the stored voice, latency plumbing, entitlement gating (typecheck + unit tests).
- **Needs a real listen:** that the voice actually *sounds* right in the Studio and in OBS.
