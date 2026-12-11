# 🎙️ Voice / TTS — learnings + gotchas (engine-owned, append as we learn)

> **Why this file:** the local-TTS path is a known spinning-wheels risk (WASM, big models,
> bundler quirks, license traps). This is the running record of **what's verified to work** and
> **what to NOT re-try**, so future loop iterations don't re-derive. Pairs with
> `VOICE_ARCHITECTURE.md` (the current architecture) and the `say`→VoiceProvider seam (`packages/ui/src/avatar/speech/voice.ts`).
>
> **Today's voice:** Pocket TTS from the shared Voice Library, synthesized by the daemon's supervised
> worker. Setup: [`VOICE_SETUP.md`](./VOICE_SETUP.md). Nothing below tells you to install an engine.

## 🕰️ History — the in-page Kokoro runtime (2026-06 → 2026-11)
> Kokoro was retired from Nakama on 2026-11-03; the voice is Pocket TTS from the Voice Library.

The free voice was Kokoro-82M through `kokoro-js` (Transformers.js + onnxruntime-web) running inside the
overlay page. Its code, dependency and model folder are gone. The gotchas below are kept because they still
teach about in-browser audio, bundling and licensing; the ones marked *(retired runtime)* only explain old commits.

### ⚠️ Gotchas (do NOT re-discover the hard way)
1. *(retired runtime)* **Model download (~86 MB q8) happened at runtime** from the HF Hub (`onnx-community/Kokoro-82M-v1.0-ONNX`). Transformers.js caches it (browser Cache/IndexedDB) so it's one-time per machine. → must **lazy-load on first `say` with provider=local**, never at overlay boot (don't stall the OBS source). Show/keep web-speech until the model is ready.
2. **OBS Browser Source = CEF, no cross-origin isolation** → `SharedArrayBuffer`/threaded WASM is unavailable, so onnxruntime-web runs **single-threaded** (slower first inference). q8 is the right dtype for CEF; webgpu may not be available in the OBS CEF build — **default `device:'wasm'`, treat webgpu as an opt-in for the in-app Studio only.**
3. *(retired runtime)* **Vite + onnxruntime-web WASM:** the `.wasm` assets must be served. Expect to set `env.backends.onnx.wasm.wasmPaths` (Transformers.js: `env.backends.onnx.wasm.*`) and/or `optimizeDeps.exclude: ['onnxruntime-web']` / `vite-plugin-static-copy`. **Verify with `pnpm --filter @nakama/ui build` after adding the dep — the build is the first server-free signal.**
4. **License hygiene (resale-critical):** audit an engine's phonemizer before shipping. Kokoro's could fall back to **espeak-ng (GPLv3)** for out-of-vocabulary words, so a permissive product needed a **g2p-en / CMUdict** English G2P or espeak-ng isolated as a separate aggregated component; the weights' license alone is not enough.
5. **Don't hard-couple the provider to one engine's helper**: `kokoro-js` was only the Kokoro *family helper*, used inside `LocalOnnxProvider`, behind a generic `VoiceProvider` API. That is why Pocket replaced it with zero change to the brain or the renderer's seam.
6. **Playback for viseme sync:** decode `audio.audio` (Float32Array @ `sampling_rate`) into a Web-Audio `AudioBuffer` (`ctx.createBuffer(1,len,sr)` + `copyToChannel`) and play via `AudioBufferSourceNode` → precise `onStart` (start) + `onEnd` (`source.onended`) for the mouth flap, and a known duration. Prefer this over an `<audio>` element (tighter control; future amplitude→jaw drive). Resume the AudioContext on first use (autoplay policy — OBS usually allows it, the in-app WebView may need a user gesture).
7. *(retired runtime)* **The `kokoro-js` dependency was a HEAVY tree** (transformers.js + onnxruntime-web, ~100 MB node_modules). Any dependency that size is added deliberately, with the lockfile committed.
8. **TS 5.7 typed-array generics bite Web Audio:** `AudioBuffer.copyToChannel(Float32Array, 0)` fails typecheck (`SharedArrayBuffer not assignable to ArrayBuffer`) because a bare `Float32Array` is now `Float32Array<ArrayBufferLike>`. **Use `buf.getChannelData(0).set(pcm)` instead** — copies the PCM in with no buffer-type strictness. (Already applied in `voice.ts`.)
9. **Keeping the dep OUT of the bundle until ready:** a VARIABLE import specifier + `/* @vite-ignore */` (`const spec='kokoro-js'; await import(/* @vite-ignore */ spec)`) makes tsc treat it as `any` (no module resolution) AND tells Vite not to bundle it → typecheck + build stay GREEN with the dep absent, and it fails gracefully at runtime → web-speech. (This is how the retired runtime stayed optional; the trick still works for any optional heavy dep.)

## 🟫 Voice-pack handoffs (what the engine CAN vs CAN'T verify)
- **Families track the voice runtimes.** The importer allowlist = `pocket-tts | chatterbox | piper | vits` (`VOICE_FAMILIES` in voicePacks.ts). `pocket-tts` = the free family; **`chatterbox` = PRO-LOCAL** (zero-shot GPU clone, `engine:"chatterbox-local"`) — it ships a **`ref.wav`** (the reference voice to clone), NOT a `model.onnx` (the model is the shared GPU runtime). Keep `VOICE_FAMILIES`/`KNOWN_ENGINES` (voicePacks.ts) + the `family` list in VOICE_ARCHITECTURE.md in sync, or new packs hard-reject on import.
- **What the engine verifies server-free (no audio perception, no runtime):** (1) `pack.json` against the contract (license `rightsCleared`, fields), (2) required files present, (3) `preview.wav` TECHNICAL check by parsing the RIFF header — channels / sampleRate / bits / duration (read `fmt ` @ offset 22/24/34, walk chunks for `data` size → `dur = dataBytes/(sr*ch*bits/8)`). That's a real "preview-pass".
- **What it CANNOT:** judge audio QUALITY (no listening), and can't run the Chatterbox runtime (it waits on the pro local voice). So pro-voice handoffs get `engineVerdict:"preview-pass"` + a `blocked` flag (audition pending the runtime) — NOT a full `pass`/promote. **Audio quality is the USER's call** (they direct the best-N picks); point them at the pack's `preview.wav` to listen.
- **Gotcha:** preview length — the contract says 2–4 s; the first batch came in ~5 s. Harmless (it's a sample), noted not blocked. Don't REVISE on it.

## 📌 Verification rule for this module
**Never mark a voice story `done` without a real audio check.** Typecheck+build prove it *compiles/bundles*, not that it *speaks*. Pocket is the only mouth and has no silent fallback: a failed line is the visible "Pocket speech failed" error, and a stored voice outside the installed catalog is an error, never a swap to another voice.
