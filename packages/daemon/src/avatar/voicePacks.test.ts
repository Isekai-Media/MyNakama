import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, access, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseVoicePack, expectedPackFiles, promoteVoicePack } from './voicePacks.js';

const valid = {
  id: 'nakama_aurora',
  name: 'Aurora',
  family: 'pocket-tts',
  gender: 'female',
  tier: 'free',
  sampleRate: 24000,
  engine: 'local-onnx',
  defaults: { rate: 1.0, pitch: 0.0 },
  tags: ['bright', 'warm'],
  license: { model: 'Apache-2.0', data: 'original-synthetic', tool: 'GPT-SoVITS', provenance: 'original', rightsCleared: true },
  preview: 'preview.wav',
  createdBy: 'foundry',
  created: '2026-06-01',
};

describe('voice-pack import contract', () => {
  it('accepts a well-formed, rights-cleared pack and normalizes it', () => {
    const res = parseVoicePack(valid, { id: 'nakama_aurora' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.pack.id).toBe('nakama_aurora');
    expect(res.pack.family).toBe('pocket-tts');
    expect(res.pack.tier).toBe('free');
    expect(res.pack.license.rightsCleared).toBe(true);
    expect(res.warnings).toHaveLength(0);
  });

  it('REJECTS a pack with no license block (resale gate)', () => {
    const { license, ...noLicense } = valid;
    void license;
    const res = parseVoicePack(noLicense);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.some((e) => e.startsWith('license:'))).toBe(true);
  });

  it('REJECTS a pack whose rights are not cleared', () => {
    const res = parseVoicePack({ ...valid, license: { ...valid.license, rightsCleared: false } });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.some((e) => e.includes('rightsCleared'))).toBe(true);
  });

  it('REJECTS an unknown family / gender / tier (provider dispatches by family)', () => {
    const res = parseVoicePack({ ...valid, family: 'bark', gender: 'robot', tier: 'ultra' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.some((e) => e.startsWith('family:'))).toBe(true);
    expect(res.errors.some((e) => e.startsWith('gender:'))).toBe(true);
    expect(res.errors.some((e) => e.startsWith('tier:'))).toBe(true);
  });

  it('collects ALL problems in one pass (id, name, sampleRate, license)', () => {
    const res = parseVoicePack({ family: 'piper', gender: 'male', tier: 'pro' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.some((e) => e.startsWith('id:'))).toBe(true);
    expect(res.errors.some((e) => e.startsWith('name:'))).toBe(true);
    expect(res.errors.some((e) => e.startsWith('sampleRate:'))).toBe(true);
    expect(res.errors.some((e) => e.startsWith('license:'))).toBe(true);
  });

  it('warns (but accepts) on a folder/manifest id mismatch + applies defaults', () => {
    const { defaults, tags, ...lean } = valid;
    void defaults;
    void tags;
    const res = parseVoicePack(lean, { id: 'different_folder' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.warnings.some((w) => w.includes('!= manifest id'))).toBe(true);
    expect(res.pack.defaults).toEqual({ rate: 1.0, pitch: 0.0 }); // defaulted
    expect(res.pack.tags).toEqual([]); // defaulted
  });

  it('rejects non-object input without throwing', () => {
    expect(parseVoicePack(null).ok).toBe(false);
    expect(parseVoicePack('nope').ok).toBe(false);
    expect(parseVoicePack(42).ok).toBe(false);
  });

  it('expectedPackFiles: pocket-tts ships a voice vector; chatterbox ships ref.wav; others ship model.onnx', () => {
    expect(expectedPackFiles('pocket-tts')).not.toContain('model.onnx');
    expect(expectedPackFiles('chatterbox')).toEqual(['pack.json', 'ref.wav']);
    expect(expectedPackFiles('piper')).toContain('model.onnx');
  });

  it('accepts a chatterbox (pro-local) pack — family allowlisted, engine recognized', () => {
    const aurora = {
      id: 'nakama_aurora',
      name: 'Aurora',
      family: 'chatterbox',
      gender: 'female',
      tier: 'pro',
      sampleRate: 24000,
      engine: 'chatterbox-local',
      license: { tool: 'Chatterbox', provenance: 'Pocket af_heart seed → MIT clone; PerTh watermark', rightsCleared: true },
      preview: 'preview.wav',
    };
    const res = parseVoicePack(aurora, { id: 'nakama_aurora' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.pack.family).toBe('chatterbox');
    expect(res.pack.tier).toBe('pro');
    expect(res.warnings).toHaveLength(0); // chatterbox-local is a known engine
  });
});

describe('voice-pack controlled promote', () => {
  let tmp: string;
  let src: string;
  let destRoot: string;

  const manifest = {
    id: 'nakama_aurora',
    name: 'Aurora',
    family: 'chatterbox',
    gender: 'female',
    tier: 'pro',
    sampleRate: 24000,
    engine: 'chatterbox-local',
    license: { tool: 'Chatterbox', provenance: 'original', rightsCleared: true },
    preview: 'preview.wav',
  };

  async function writeSrc(pack: object, files: string[]): Promise<void> {
    await mkdir(src, { recursive: true });
    await writeFile(join(src, 'pack.json'), JSON.stringify(pack));
    for (const f of files) await writeFile(join(src, f), 'x');
  }

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'nakama-voicepack-'));
    src = join(tmp, 'source', 'nakama_aurora');
    destRoot = join(tmp, 'voices');
  });
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('promotes a valid pack — copies only the contract files (ref.wav + preview), atomically', async () => {
    await writeSrc(manifest, ['ref.wav', 'preview.wav', 'maker_notes.txt']);
    const r = await promoteVoicePack(src, { destRoot });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const files = (await readdir(r.dest)).sort();
    expect(files).toEqual(['pack.json', 'preview.wav', 'ref.wav']); // maker_notes.txt NOT copied
    await expect(access(join(destRoot, '.promoting-nakama_aurora'))).rejects.toBeTruthy(); // temp cleaned
  });

  it('REFUSES to promote an uncleared-license pack', async () => {
    await writeSrc({ ...manifest, license: { rightsCleared: false } }, ['ref.wav', 'preview.wav']);
    const r = await promoteVoicePack(src, { destRoot });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.includes('rightsCleared'))).toBe(true);
  });

  it('REFUSES when a required family file is missing (chatterbox needs ref.wav)', async () => {
    await writeSrc(manifest, ['preview.wav']); // no ref.wav
    const r = await promoteVoicePack(src, { destRoot });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.some((e) => e.includes('ref.wav'))).toBe(true);
  });

  it('refuses to clobber an existing pack unless overwrite is set', async () => {
    await writeSrc(manifest, ['ref.wav', 'preview.wav']);
    expect((await promoteVoicePack(src, { destRoot })).ok).toBe(true);
    const second = await promoteVoicePack(src, { destRoot });
    expect(second.ok).toBe(false);
    expect((await promoteVoicePack(src, { destRoot, overwrite: true })).ok).toBe(true);
  });
});
