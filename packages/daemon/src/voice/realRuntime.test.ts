import { expect, it } from 'vitest';
import { VoiceService } from './service.js';
import { VoiceWorker } from './worker.js';
import { readVoiceLibrary } from './library.js';

it.runIf(process.env.NAKAMA_VOICE_RUNTIME_TEST === '1')('published Pocket voices speak and Nemotron recognizes through supervised JSON transport', async () => {
  const pids: number[] = [], measurements: object[] = [];
  const service = new VoiceService(readVoiceLibrary, (kind, assets) => {
    const worker = new VoiceWorker(assets.workers, assets[kind], kind === 'pocket' ? 'pocket.py' : 'asr-sherpa.py');
    if (worker.pid) pids.push(worker.pid);
    return worker;
  });
  const owner = service.open(), wave: number[] = [];
  const line = ['Welcome to the den, Tiamat!', 'Grab a seat by the fire, the dragon has been saving it for you all night long.'];
  try {
    const assets = await readVoiceLibrary();
    expect(assets.sourceCommit).toMatch(/^[a-f0-9]{40}$/);
    for (let run = 0; run < 3; run++) {
      const started = performance.now(); let first = 0, samples = 0;
      for (const text of line) await service.synth(owner, text, 'azelma', packet => {
        first ||= performance.now() - started;
        const bytes = Buffer.from(packet.pcm, 'base64'); samples += bytes.length / 4;
        if (run === 0) for (let i = 0; i < bytes.length; i += 4) wave.push(bytes.readFloatLE(i));
      });
      measurements.push({ engine: 'pocket', voice: 'azelma', run: run ? 'warm' : 'cold', firstPcmMs: Math.round(first), fullSynthesisMs: Math.round(performance.now() - started), audioSeconds: samples / 24000 });
    }
    for (const voice of assets.voices.filter(voice => voice.reference)) {
      let packets = 0;
      await service.synth(owner, 'Welcome to the den.', voice.id, () => { packets++; });
      expect(packets).toBeGreaterThan(0);
      measurements.push({ customVoice: voice.id, packets });
    }
    const resampled = new Float32Array(Math.floor(wave.length * 2 / 3));
    for (let i = 0; i < resampled.length; i++) {
      const source = i * 1.5, left = Math.floor(source), fraction = source - left;
      resampled[i] = wave[left]! * (1 - fraction) + (wave[left + 1] ?? wave[left]!) * fraction;
    }
    let result: { text: string; asrMs: number } | undefined;
    const recognitionStart = performance.now();
    for (let offset = 0; offset < resampled.length; offset += 16000 * 5) {
      const part = resampled.slice(offset, offset + 16000 * 5);
      result = await service.transcribe(owner, 'native-proof', Buffer.from(part.buffer).toString('base64'), offset + part.length === resampled.length);
    }
    expect(result?.text.toLowerCase()).toContain('welcome');
    measurements.push({ engine: 'nemotron', recognitionTotalMs: Math.round(performance.now() - recognitionStart), finalInferenceMs: result?.asrMs, text: result?.text });
    console.info('NAKAMA_VOICE_RUNTIME_PROOF', JSON.stringify({ sourceCommit: assets.sourceCommit, measurements, guardianPids: pids }));
  } finally { await service.close(owner); await service.stop(); }
  for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow();
}, 240000);
