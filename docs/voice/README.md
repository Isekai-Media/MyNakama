# Voice

## What it does
The companion can speak out loud and hear the user, all on the user's own PC and on the CPU. Voice is optional:
- With no voice installed, every reply shows in the speech bubble as text, and the user types from **Open chat**.
- One button installs the voice: Pocket TTS by Kyutai for speech, with its 19 built-in voices and no voice
  cloning, and Nemotron for hearing.
- Nothing about voice is in the installer, and nothing is sent anywhere.

## Main parts and how they talk
- **The install** (`voice/install/`). The voice comes from a fixed list of files, each fetched from its
  publisher's own address and pinned to a version and a sha256 (`voice/install/manifest.ts`). Nothing outside that
  list is ever fetched: no search, no login.
  - The list holds an embeddable Python, the wheels the workers import, the Pocket weights, the voices and the
    Nemotron model.
  - It lands in `<data folder>/voice`, which `NAKAMA_VOICE_DIR` overrides, with a receipt (`voice/install/assets.ts`).
  - A failed install says why in one plain sentence and resumes where it stopped (`voice/install/installer.ts`).
- **Where the voice comes from** (`VOICE_SOURCES` in `contracts/src/voice.ts`):
  - **`nakama`**: Nakama's own install comes first.
  - **`library`**: with no own install, a developer can point the daemon at an existing shared voice library
    (`VOICE_LIBRARY_ROOT`). Its published contract is verified before use (`voice/library.ts`).
  - **`none`**: no voice yet. The hub then runs muted and the bubble carries the words (`voice/controlModule.ts`).
- **Workers** (`packages/daemon/voice-runtime/`, `voice/worker.ts`). Speech and hearing run as supervised Python
  workers, one per engine, under `python -I`. The daemon talks to them over a JSON line protocol, one request at a
  time per engine (`voice/service.ts`).
- **Speaking.** Every spoken line goes through the say lane of `avatar/avatarChannel.ts`, the single writer of the
  companion's body and mouth. One line plays at a time. On overflow the oldest filler is shed, never a reply someone
  is waiting for (`voice/sayShed.ts`).
  - Streamed audio belongs to the page that asked for it. The panel plays it (`packages/ui/src/voice/player.ts`),
    and the jaw follows the dry signal ([JAW contract](../engine/contracts/JAW.md)).
  - Voices are listed and chosen per persona (`voice/choice.ts`). The default is `azelma`,
    and a voice marked noncommercial is never offered.
- **Hearing.** The mic is off at every launch and the page owns it (`voice/micWanted.ts`). Recognised sentences go
  only to the [brain](../brain/README.md)'s conversation role. Mic events are rate-limited (`voice/micEvents.ts`).
- **Timings.** The service logs `[voice]` lines: first audio, full synthesis and playback end per phrase, and
  recognition latency.

## Where the code lives
`packages/daemon/src/voice/` (and `install/`), `packages/daemon/voice-runtime/` (the worker scripts),
`packages/ui/src/voice/` (mic, talk controller, player, install UI), `packages/ui/src/avatar/voice*.ts`,
`packages/contracts/src/voice.ts`.

## How it is tested
Colocated vitest suites. The install is tested against a fake fetcher, including checksum and resume cases
(`voice/install/*.test.ts`). The worker protocol and the shed rule have their own tests. How it actually sounds,
the real mic, and audio in OBS can only be checked by listening.

## Deeper docs
- [../engine/VOICE_ARCHITECTURE.md](../engine/VOICE_ARCHITECTURE.md): the say → VoiceProvider seam and the tier history.
- [../engine/TTS_RUNTIME_ARCHITECTURE.md](../engine/TTS_RUNTIME_ARCHITECTURE.md): the streaming TTS runtime.
- [../engine/VOICE_SETUP.md](../engine/VOICE_SETUP.md) and [../engine/VOICE_TTS_LEARNINGS.md](../engine/VOICE_TTS_LEARNINGS.md).
- [../../THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md): the voice parts' licences and the voices' credits.

## Keep this page true
A change to how this pillar works updates this page in the same branch.
