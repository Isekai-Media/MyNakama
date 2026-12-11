# TTS Runtime Architecture — non-blocking, streaming, conversation-ready

> **Scope:** HOW speech is produced at runtime so the render never stutters and turns feel
> instant. This is the *execution model* below the provider **seam** — the seam itself
> (brain → `say{text,voiceParams}` → `VoiceProvider` → audio; voices-as-packs; tier ladder)
> is locked in **`VOICE_ARCHITECTURE.md`** and does **not** change here. We only change *how
> a provider runs* (off-thread, chunked, streamed) and *how audio + caption + mouth stay
> in sync*.
>
> **Status (2026-11-03):** P1 and P2 are built on Pocket TTS. Synthesis runs in the daemon's supervised
> Pocket worker (its own process, from the shared Voice Library's runtime through `contract/v1`), never on
> the render thread; `ttsChunker.ts` cuts the phrases; PCM packets stream over the voice socket, are
> validated in the page (`packetPcm`) and play through `GaplessQueue`; `onStart` fires on the first played
> sample. Kokoro was retired from Nakama on 2026-11-03; the voice is Pocket TTS from the
> Voice Library. The "Why" below is the problem statement that drove the design.

## Why (the problems that drove it)

1. **The render FROZE during synthesis.** The first in-page runtime's `LocalOnnxProvider.speak()` did
   `await engine.generate(text)` — WASM inference **on the main thread**, the same thread as the
   `requestAnimationFrame` render loop. For the ~0.5–3 s a line took to synthesize, the avatar was frozen. Unacceptable on stream — it reads as a
   crash/buffering. **This is the #1 priority.**
2. **Caption ↔ audio desync.** The bubble is shown immediately (`cmd:'think' on+text`) but the
   `say` audio only plays *after* the full line is synthesized (seconds later). The words appear,
   then the voice catches up. For idle thoughts AND mention/alert replies.
3. **First-audio latency = whole-line latency.** We synthesize the ENTIRE utterance before a
   single sample plays. A 3-sentence reply waits for all 3 before talking.
4. **No conversation pipeline.** Voice-in (STT) → reply → voice-out is sequential and blocking;
   there is no incremental "start talking as soon as the user stops" path, and no barge-in.

## Principles

- **Never block the render thread.** All heavy synthesis runs off the main thread (the daemon's
  Pocket worker and the sidecar are separate processes). The render loop must stay at FPS even
  mid-synthesis. *This is the load-bearing rule — everything else is secondary to it.*
- **First audio ASAP, then stream.** Synthesize the FIRST chunk (clause/sentence), start playing
  it, and synthesize the rest while it plays. Perceived latency = time-to-first-chunk, not
  time-to-full-line.
- **The renderer is the sync point.** Caption reveal + mouth visemes are driven by *actual audio
  playback events* (first-sample `onStart`, `onBoundary`), never by wall-clock guesses.
- **Provider-agnostic.** Pocket (the daemon's worker), Chatterbox (sidecar) and cloud all expose the same
  streaming contract; the renderer/brain are identical across them.
- **#104-safe + AV-safe.** No `claude -p`/API in the runtime; synthesis is local models (the Voice
  Library's workers) only. Low system impact while the GPU games + encodes.

## Target pipeline

```
                                 ┌─────────────────── main thread (render @ 60fps, NEVER blocks) ───────────────────┐
text (say / reply chunk) ─▶ chunker ─▶ synth request ──┐                                                            │
                                                        │  voice WS                                                 │
                                              ┌─────────▼─────────┐         PCM chunk (transferable)                │
                                              │  TTS WORKER       │ ─────────────────────────────────▶ AUDIO QUEUE  │
                                              │  (daemon's Pocket │                                     (gapless,    │
                                              │   worker process) │                                     Web-Audio    │
                                              └───────────────────┘                                     scheduled)  │
                                              (or: daemon → Chatterbox sidecar, streamed WAV chunks)        │        │
                                                                                                            ▼        │
                                                                                       onStart(first sample) ─▶ reveal caption + open mouth
                                                                                       onBoundary ─────────▶ word-stream caption / viseme
                                                                                       onEnd ──────────────▶ close mouth, hide caption
                                                                                                            └────────┘
```

### 1. Off-thread synthesis (fixes the freeze) — **P1, highest priority**
- A dedicated **TTS worker** owns the engine: the daemon's supervised Pocket worker, spawned from the
  Voice Library's runtime. The page sends `synth {text, voice}` over the voice socket; the daemon streams
  back ordered PCM packets (24 kHz float32). The render loop never touches inference.
- Synthesis is out of the page entirely, so the OBS CEF threading limits never reach it.
- The Chatterbox **sidecar** is already off-process; the browser side just needs to consume its
  output incrementally (below) instead of one `arrayBuffer()` await.
- `PocketVoiceProvider` is the thin page-side shim over the worker; its public `VoiceProvider`
  API is unchanged (the seam holds), so the renderer/brain don't move.

### 2. Chunked synthesis + gapless playback — **P2**
- **Chunker:** split the utterance into clauses/sentences (punctuation + a max-length guard) so
  the first chunk is short → fast first audio. Pure + unit-testable (`ttsChunker.ts`).
- **Audio queue:** a Web-Audio scheduler that plays chunk N and schedules N+1 to start exactly at
  N's end (`AudioBufferSourceNode.start(when)`), so multi-chunk speech has **no gaps/clicks**.
  One `AudioContext`, reused; FX chain (voice-FX) splices in once.
- Generation pipelines AHEAD of playback (generate N+1 while N plays) — bounded queue depth.

### 3. Caption ↔ audio sync (fixes the desync) — **P1/P2**
- The renderer holds the caption text but **reveals it on the first-sample `onStart`**, so words
  and voice appear together. `cmd:'think'` (text) and `cmd:'say'` are correlated in the renderer
  (a `caption` field on `say`, or a matched id) so a thought/reply shows its bubble exactly when
  its audio starts — not when the daemon emitted it.
- With `onBoundary`, optionally **stream the caption word-by-word** in lockstep with audio (true
  karaoke feel). Mouth visemes already ride `onStart`/`onEnd`; phoneme-accurate visemes layer on
  `onBoundary` later (FLAG-G).
- TTS-off (mouth-only) path stays: caption still reveals on the synthetic `onStart` beat.

### 4. Conversation mode (STT → TTS) — **P3** (architected now, built when the convo phase opens)
The STT seam already streams (`SttProvider` `onPartial`/`onFinal`, `docs` per VOICE_ARCHITECTURE).
The convo loop turns that into timely, overlapped speech:
```
mic ─▶ streaming STT (onPartial…) ─▶ SEMANTIC ENDPOINT detector ─▶ "user is done"
                                                                      │
                                          (start the turn the instant they stop, not on a fixed timer)
                                                                      ▼
                                              brain CLI (#104 pool) streams reply TOKENS
                                                                      │  as tokens arrive
                                                                      ▼
                                              chunker → TTS worker/sidecar (chunked) → audio queue
```
- **Semantic endpointing:** don't wait a fixed silence timeout — combine VAD silence + a
  lightweight "is this a complete thought?" check so the avatar replies the moment the user
  finishes, not a beat later. (Lite: VAD + punctuation/length heuristic; pro: a small endpoint
  model.) Tunable; this is the single biggest lever on "feels like a real conversation."
- **Speculative start:** begin drafting/queuing the reply on a high-confidence partial; commit on
  final. Cancel cleanly if the partial revises (cheap, since synthesis is chunked + cancellable).
- **Incremental TTS:** as reply tokens stream from the CLI, chunk + synthesize per sentence so the
  avatar starts speaking the first sentence while the CLI is still writing the rest. No
  wait-for-full-reply.

### 5. Barge-in / full-duplex — **P4** (future)
- STT stays hot **while TTS plays**. On detected user speech (VAD over the user's mic, not the
  avatar's output — needs echo handling), **duck then cancel** the audio queue + worker job, drop
  the in-flight reply, and listen. The queue is built cancellable (stop scheduled sources, flush
  pending chunks, abort the worker job / sidecar request) so an interrupt is instant.
- Echo/feedback: prefer headset capture; AEC (browser `echoCancellation`) on the mic; gate STT by
  "is the avatar currently speaking" confidence.

## Latency budget (conversation target ≤ ~700 ms user-stop → first avatar audio)

| Leg | Target | Lever |
|---|---|---|
| user stop → endpoint fired | ≤ 150 ms | semantic endpointing (not a 1 s silence timer) |
| endpoint → first reply token | ≤ 200 ms | warm CLI in the #104 pool; streamed tokens |
| first token → first TTS chunk submitted | ≤ 50 ms | sentence chunker, submit on first clause |
| synth first chunk → first sample | ≤ 250 ms | short first chunk, warm worker/session, WebGPU |
| **total user-stop → first audio** | **≤ ~700 ms** | overlap all of the above |

Instrument every leg via the existing `LatencyTracker` / `onLatency` telemetry (already have
`say_to_audio`, `event_to_reaction`): add `stt_endpoint`, `reply_first_token`,
`say_to_first_chunk`, `turn_latency`. Surface in Studio so we can tune against numbers, not vibes.

## Provider contract (extension — additive, seam unchanged)
Add an **optional streaming method** to `VoiceProvider`; `speak()` stays for back-compat and
becomes a thin wrapper over it.
```ts
interface VoiceProvider {
  // …existing: id, isAvailable, speak, cancel, dispose
  /** Stream synthesis: synth + enqueue chunk-by-chunk; resolves when the LAST chunk finishes
   *  playing. Drives onStart (first sample), onBoundary, onEnd. Cancellable mid-stream. */
  speakStream?(chunks: AsyncIterable<string> | string, params: VoiceParams, cb?: SpeakCallbacks): Promise<void>;
}
```
- **Pocket:** the daemon's worker generates per phrase; PCM packets → audio queue.
- **Chatterbox sidecar:** the daemon endpoint streams WAV/PCM chunks (HTTP chunked / WS) instead
  of one blob; the browser decodes + enqueues as they arrive. **→ Voice-pipeline dependency:** the
  sidecar needs a *streaming* synth endpoint for conversation mode (chunked PCM out). Coordinate
  via COMMS when P3 starts; the contract goes in `ENGINE_ASSET_CONTRACT.md`.
- **web-speech:** already chunk-free + low-latency; it's the floor, no streaming work needed.

## Build order (phases)
- **P1 — De-freeze + caption sync (ship first).** Synthesis off the render thread (built: the daemon's Pocket worker);
  caption reveals on first-audio `onStart`. Covers the local voice AND verifies the sidecar path doesn't
  block. *This alone fixes the two bugs the user reported.*
- **P2 — Chunked streaming + gapless queue.** Sentence chunker + Web-Audio scheduled queue;
  first-audio latency drops to first-chunk; optional word-stream caption.
- **P3 — Conversation incremental TTS.** Semantic endpointing + speculative start + per-sentence
  TTS as the CLI streams. (Convo phase.)
- **P4 — Barge-in / full-duplex.** Always-hot STT + instant cancel + echo handling.
- **P5 — Latency hardening.** Warm pools, prefetch first chunk, WebGPU tuning, budget dashboards.

## Constraints recap
- **#104:** synthesis = local models / sidecar only; the reply TEXT comes from the subscription
  CLI pool, never `claude -p`/API.
- **AV-safe:** Nakama ships no speech engine or binary; the engines live in the shared Voice Library,
  plus the (opt-in, Phase-5-documented) GPU sidecar.
- **Render first:** if a tradeoff ever pits audio latency against render smoothness, smoothness
  wins — a half-second-later voice is fine; a frozen avatar is not.
