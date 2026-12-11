# Third-party notices: the voice engine

Nakama's voice engine is not part of Nakama's own code and is not inside its installer. When you choose
**Install voice engine**, Nakama downloads each part below from its publisher's own address. Every file is pinned to one
version and checked against its published checksum. Everything is saved in Nakama's own folder
(`<your Nakama folder>/voice`). Each part keeps its own licence. The licence texts are in [`licenses/`](licenses/), copied
word for word from the publishers. Each Python package's own licence files also install with it, inside
`voice/python/Lib/site-packages/<package>.dist-info`.

The fixed list of addresses, sizes and checksums is `packages/daemon/src/voice/install/manifest.ts`.

## Speech: Pocket TTS, by Kyutai

| Part | Version | Licence | Text |
|---|---|---|---|
| Pocket TTS code (`pocket-tts`) | 4.0.1 | MIT | [licenses/pocket-tts/LICENSE](licenses/pocket-tts/LICENSE) |
| Pocket TTS weights **without voice cloning** (`kyutai/pocket-tts-without-voice-cloning`, English model, tokenizer and 19 voice embeddings) | revision `a7056f505a4a8ca72d8b5fb1440071d6f1a35739` | CC BY 4.0 | [licenses/CC-BY-4.0.txt](licenses/CC-BY-4.0.txt) |

The model and voice weights are by Kyutai (https://huggingface.co/kyutai/pocket-tts-without-voice-cloning). They are
licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/) and Nakama uses them unmodified. Nakama ships
no voice-cloning weights and offers no custom, designed or cloned voice.

**Prohibited use.** Kyutai's prohibited-use terms for the model apply to every use of Nakama's voice. The text is in
[licenses/pocket-tts/PROHIBITED-USE.md](licenses/pocket-tts/PROHIBITED-USE.md).

### The 19 built-in voices

Nakama offers these voices and no others. The voices cosette and jean are left out: they are licensed for
non-commercial use only.

**CC0 (no credit required):** marius, javert (Unmute Voice Donation Project, https://unmute.sh/voice-donation),
bill_boerst, peter_yearsley, stuart_bell, caro_davy (Voice-Zero, from LibriVox, https://github.com/OwenTyme/voice-zero).
Licence: [licenses/CC0-1.0.txt](licenses/CC0-1.0.txt).

**CC BY 4.0. These 13 voices carry this credit:**

| Voice | Credit |
|---|---|
| alba | Voice-acted by Alba MacKenna, CC BY 4.0. Voice embedding by Kyutai (kyutai/tts-voices, Pocket TTS). |
| anna, vera, fantine, charles, paul, eponine, azelma, george, mary, jane, michael, eve | From the Voice Cloning Toolkit (VCTK) dataset, University of Edinburgh (https://datashare.ed.ac.uk/handle/10283/3443), CC BY 4.0. Voice embedding by Kyutai (kyutai/tts-voices, Pocket TTS). |

The VCTK recordings are speakers p228 (anna), p229 (vera), p244 (fantine), p254 (charles), p259 (paul), p262 (eponine),
p303 (azelma), p315 (george), p333 (mary), p339 (jane), p360 (michael) and p361 (eve), sentence 23, enhanced by Kyutai.
Licence: [licenses/CC-BY-4.0.txt](licenses/CC-BY-4.0.txt). CC BY grants no publicity or privacy rights in a speaker's
voice (CC BY 4.0, section 2(b)(1)).

## Hearing: Nemotron, by NVIDIA

| Part | Version | Licence | Text |
|---|---|---|---|
| Nemotron Speech Streaming EN 0.6b, int8 ONNX export for sherpa-onnx (`csukuangfj2/sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25`) | revision `52056fdc070914a48dcd68b31b44d6a6f5b85902` | NVIDIA Open Model License | [licenses/nemotron/NVIDIA-Open-Model-License.txt](licenses/nemotron/NVIDIA-Open-Model-License.txt) |

[licenses/nemotron/Notice](licenses/nemotron/Notice): Licensed by NVIDIA Corporation under the NVIDIA Open Model
License. Use of the model follows NVIDIA's Trustworthy AI terms:
https://www.nvidia.com/en-us/agreements/trustworthy-ai/terms/

## The runtime

| Part | Version | Licence | Text |
|---|---|---|---|
| Python, Windows embeddable package (python.org) | 3.13.15 | PSF License | [licenses/python/LICENSE.txt](licenses/python/LICENSE.txt) |
| PyTorch, CPU build (download.pytorch.org) | 2.15.0+cpu | BSD-3-Clause style; bundled third-party licences in the wheel | [licenses/python-packages/torch-2.15.0+cpu/LICENSE](licenses/python-packages/torch-2.15.0+cpu/LICENSE) |
| sherpa-onnx | 2.0.1 | Apache-2.0 | [licenses/python-packages/sherpa_onnx-2.0.1/LICENSE](licenses/python-packages/sherpa_onnx-2.0.1/LICENSE) |
| sherpa-onnx-core (carries ONNX Runtime) | 2.0.1 | Apache-2.0; ONNX Runtime: MIT | [licenses/python-packages/sherpa_onnx-2.0.1/LICENSE](licenses/python-packages/sherpa_onnx-2.0.1/LICENSE), [licenses/onnxruntime/LICENSE](licenses/onnxruntime/LICENSE), [licenses/onnxruntime/ThirdPartyNotices.txt](licenses/onnxruntime/ThirdPartyNotices.txt) |
| NumPy | 2.5.4 | BSD-3-Clause and bundled licences | [licenses/python-packages/numpy-2.5.4/LICENSE.txt](licenses/python-packages/numpy-2.5.4/LICENSE.txt) |
| SciPy | 1.18.1 | BSD-3-Clause and bundled licences | [licenses/python-packages/scipy-1.18.1/LICENSE.txt](licenses/python-packages/scipy-1.18.1/LICENSE.txt) |
| safetensors | 0.8.0 | Apache-2.0 | [licenses/python-packages/safetensors-0.8.0/LICENSE](licenses/python-packages/safetensors-0.8.0/LICENSE) |
| tokenizers | 0.23.3 | Apache-2.0 | [licenses/python-packages/tokenizers-0.23.3/LICENSE](licenses/python-packages/tokenizers-0.23.3/LICENSE) |
| sentencepiece | 0.2.2 | Apache-2.0 | [licenses/python-packages/sentencepiece-0.2.2/LICENSE](licenses/python-packages/sentencepiece-0.2.2/LICENSE) |
| huggingface_hub | 2.4.0 | Apache-2.0 | [licenses/python-packages/huggingface_hub-2.4.0/LICENSE](licenses/python-packages/huggingface_hub-2.4.0/LICENSE) |
| requests | 2.34.2 | Apache-2.0 | [licenses/python-packages/requests-2.34.2/](licenses/python-packages/requests-2.34.2/) |
| pydantic, pydantic_core | 2.14.2, 2.50.2 | MIT | [licenses/python-packages/](licenses/python-packages/) |
| PyYAML, annotated-types, charset-normalizer, typing-inspection, urllib3 | 6.0.3, 0.8.0, 3.5.2, 0.4.4, 2.8.0 | MIT | [licenses/python-packages/](licenses/python-packages/) |
| idna | 3.20 | BSD-3-Clause | [licenses/python-packages/idna-3.20/LICENSE.md](licenses/python-packages/idna-3.20/LICENSE.md) |
| typing_extensions | 4.16.0 | PSF-2.0 | [licenses/python-packages/typing_extensions-4.16.0/LICENSE](licenses/python-packages/typing_extensions-4.16.0/LICENSE) |
| sympy, mpmath, colorama, httpx2 | 1.14.0, 1.3.0, 0.4.6, 2.16.0 | BSD-3-Clause / BSD, as in each file | [licenses/python-packages/](licenses/python-packages/) |
| filelock, setuptools | 4.2.6, 84.2.1 | MIT | [licenses/python-packages/](licenses/python-packages/) |
| certifi | 2026.10.23 | MPL-2.0 | [licenses/python-packages/certifi-2026.10.23/LICENSE](licenses/python-packages/certifi-2026.10.23/LICENSE) |
| tqdm | 4.70.1 | MPL-2.0 and MIT | [licenses/python-packages/tqdm-4.70.1/LICENCE](licenses/python-packages/tqdm-4.70.1/LICENCE) |

The worker scripts in `packages/daemon/voice-runtime/` are Nakama's own code, under Nakama's [LICENSE](LICENSE).
