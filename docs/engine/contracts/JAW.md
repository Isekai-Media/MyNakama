# The jaw: the mouth with the voice

The companion's jaw opens with its own voice. This page says what a creature card may set,
and what the engine does with it. Module: `packages/ui/src/avatar/face/jaw.ts` (the layer, `readJawTuning`), with
`packages/ui/src/avatar/speech/voiceEnvelope.ts` (the loudness). Test: `face/jaw.contract.test.ts` pins this page to them.

## Which bone

`behaviour.jaw.bone` if given, else the look-at rig's `behaviour.lookAt.jaw` ([LOOK_AT.md](LOOK_AT.md), D3: `Jaw`,
a leaf under `Head`). It opens about the model's left (D3's `stretch_yawn` opens 26.7° about the same axis).
Without a jaw bone the creature has no mouth movement, and the engine says so once, when it loads.

## What it follows

- **Speaking, with live audio** (Pocket TTS: the analyser on the dry voice before the FX and the volume):
  the level above `closedBelow`, scaled to 0..1, times `openDeg`.
- **Speaking, no audio graph** (web-speech, the mouth-only fallbacks): the renderer's synthetic lip-flap.
- **Not speaking:** it eases shut, exactly to the clip's own jaw.
- **A clip that owns `jaw`** (a yawn) has it: the layer fades out over 0.2 s and back after (LOOK_AT's yield rule).

The loudness is RMS over 512-sample windows, linear in dB from the floor (0) to the ceiling (1), measured on the
2026-10-29 audition WAVs (two engines since retired from Nakama; the voice is Pocket TTS from 2026-11-03): voiced windows sit at −30 to −12 dBFS (p98 −11.6), and word gaps
fall away below −50. Smoothed with a fast attack (0.02 s) and a slower release (0.12 s); live for 0.25 s after
the last audible window.

## The data (optional; the engine's defaults stand without it)

```json pin
{
  "contract": "jaw",
  "version": 1,
  "keys": ["bone", "openDeg", "closedBelow", "attackSeconds", "releaseSeconds", "flapRate"],
  "defaults": { "openDeg": 12, "closedBelow": 0.08, "attackSeconds": 0.03, "releaseSeconds": 0.08, "flapRate": 12 },
  "maxOpenDeg": 30,
  "envelope": { "floorDb": -50, "ceilingDb": -12, "attackSeconds": 0.02, "releaseSeconds": 0.12, "holdSeconds": 0.25, "fftSize": 512 }
}
```

| Key | Default | Meaning |
|---|---|---|
| `bone` | `lookAt.jaw` | the jaw bone's name |
| `openDeg` | 12 | the turn at full open, degrees (0 < x ≤ 30: speech, never a yawn) |
| `closedBelow` | 0.08 | levels at or under this read closed (the gaps between words) |
| `attackSeconds` | 0.03 | how fast it opens (time constant) |
| `releaseSeconds` | 0.08 | how fast it closes (time constant) |
| `flapRate` | 12 | the synthetic flap's phase rate, radians per second |

A key outside its range keeps its default, and the engine says why.

```json example
{ "openDeg": 10, "closedBelow": 0.1 }
```

```json example
{ "bone": "Jaw", "openDeg": 14, "attackSeconds": 0.025, "releaseSeconds": 0.1, "flapRate": 11 }
```

```json invalid
{ "openDeg": 40 }
```

```json invalid
{ "closedBelow": 1, "releaseSeconds": 0 }
```
