import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  VOICE_INSTALL_DISK_BYTES, VOICE_INSTALL_DOWNLOAD_BYTES, VOICE_INSTALL_QUESTION, VOICE_INSTALL_STEP_NAMES,
  type VoiceInstallSnapshot, type VoiceInstallState, type VoiceInstallStep, type VoiceSource,
} from '@nakama/contracts/voice';
import { logger } from '../../core/logger.js';
import { alreadyPinned, downloadPinned, DownloadFault, type Fetcher } from './download.js';
import { installPaths, readReceipt, voiceInstallRoot, voiceRuntimeDir, type InstallReceipt } from './assets.js';
import { PYTHON_ZIP, VOICE_FILES, VOICE_MANIFEST_ID, type PinnedFile } from './manifest.js';

/** The plain sentences a failed install shows; the log keeps the detail. Text mode stays whatever happens. */
export const INSTALL_FAILED = {
  network: "The voice download stopped. Check your internet connection and try again; it picks up where it stopped. Text chat keeps working.",
  checksum: "A voice file didn't match its check, so it was thrown away. Try again. Text chat keeps working.",
  disk: "There isn't enough room, or permission, to save the voice engine in Nakama's folder. Free some space and try again. Text chat keeps working.",
  other: "The voice engine couldn't be set up. Try again; Nakama's log has the details. Text chat keeps working.",
} as const;
const failureSentence = (error: unknown): string => {
  if (error instanceof DownloadFault) return error.kind === 'checksum' ? INSTALL_FAILED.checksum : error.kind === 'disk' ? INSTALL_FAILED.disk : error.kind === 'network' ? INSTALL_FAILED.network : INSTALL_FAILED.other;
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOSPC' || code === 'EACCES' || code === 'EPERM' ? INSTALL_FAILED.disk : INSTALL_FAILED.other;
};

/** Runs one program and resolves its stdout; the installer's only processes (Windows tar, the downloaded Python). */
type Runner = (file: string, args: string[]) => Promise<string>;
const run: Runner = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { windowsHide: true, maxBuffer: 8 << 20, timeout: 900_000 }, (error, stdout, stderr) => {
    if (error) reject(new Error(`${error.message.split('\n')[0]}${stderr ? `: ${String(stderr).trim().slice(-400)}` : ''}`)); else resolve(String(stdout));
  });
});
const windowsTar = () => join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

interface InstallerOptions {
  root?: string; runtime?: string; fetcher?: Fetcher; runner?: Runner;
  /** Whether the Voice Library answers today (only asked while Nakama's own folder is empty). */
  libraryUsable?: () => Promise<boolean>;
  /** Called once a finished install is in place, so the service can retire workers started from the library. */
  onInstalled?: () => void;
}

/**
 * The one-button voice install: every row of the fixed list, step by step, into Nakama's own folder. Retry is the same
 * call: finished files are kept (size and checksum), a half-downloaded file resumes, and a finished step is skipped by
 * its marker. Every step writes one log line when it starts and one when it ends or fails. Never blocks the app: the
 * install runs beside it and a failure is a state with a plain sentence.
 */
export class VoiceInstaller {
  private readonly root: string;
  private readonly runtime: string;
  private state: VoiceInstallState = 'idle';
  private step: VoiceInstallStep | undefined;
  private error: string | undefined;
  private done = new Map<string, number>();
  private current = 0;
  private running: Promise<void> | null = null;
  private readonly total = VOICE_FILES.reduce((sum, file) => sum + file.bytes, 0);
  constructor(private readonly opts: InstallerOptions = {}) {
    this.root = opts.root ?? voiceInstallRoot();
    this.runtime = opts.runtime ?? voiceRuntimeDir();
  }
  get folder(): string { return this.root; }

  /** The "voice is installed" fact: own folder finished, else the library while the own folder holds no receipt. */
  async snapshot(): Promise<VoiceInstallSnapshot> {
    const receipt = await readReceipt(this.root);
    let source: VoiceSource = 'none', installed = false;
    if (receipt !== null) { source = 'nakama'; installed = receipt !== 'invalid' && receipt.manifest === VOICE_MANIFEST_ID; }
    else if (await (this.opts.libraryUsable?.() ?? Promise.resolve(false))) { source = 'library'; installed = true; }
    const state: VoiceInstallState = this.state === 'idle' && source === 'nakama' && installed ? 'done' : this.state;
    const bytesDone = state === 'done' ? this.total : [...this.done.values()].reduce((a, b) => a + b, 0) + this.current;
    return {
      installed, source, state, bytesDone, bytesTotal: this.total,
      ...(this.step ? { step: this.step, stepName: VOICE_INSTALL_STEP_NAMES[this.step] } : {}),
      ...(state === 'failed' && this.error ? { error: this.error } : {}),
      downloadBytes: VOICE_INSTALL_DOWNLOAD_BYTES, diskBytes: VOICE_INSTALL_DISK_BYTES, question: VOICE_INSTALL_QUESTION,
    };
  }

  /** Start the install, or retry it after a failure; while it runs, the same call joins it. Resolves when it ends. */
  start(): Promise<void> {
    if (this.running) return this.running;
    this.state = 'installing'; this.error = undefined; this.current = 0;
    this.running = this.install().then(() => { this.state = 'done'; this.step = undefined; }, (error: unknown) => {
      this.state = 'failed'; this.error = failureSentence(error);
      logger.warn({ evt: 'voice.install', step: this.step, detail: error instanceof Error ? error.message : String(error) }, 'voice install: failed; text mode stays');
    }).finally(() => { this.running = null; this.current = 0; });
    return this.running;
  }

  private async install(): Promise<void> {
    const receipt = await readReceipt(this.root);
    if (receipt !== null && receipt !== 'invalid' && receipt.manifest === VOICE_MANIFEST_ID) {
      logger.info({ evt: 'voice.install', root: this.root }, 'voice install: already installed');
      for (const file of VOICE_FILES) this.done.set(file.to, file.bytes);
      return;
    }
    logger.info({ evt: 'voice.install', root: this.root, manifest: VOICE_MANIFEST_ID, files: VOICE_FILES.length, bytes: this.total }, 'voice install: started');
    await mkdir(this.root, { recursive: true });
    await this.stage('runtime', async () => { await this.fetchAll('runtime'); await this.unpackPython(); });
    await this.stage('packages', async () => { await this.fetchAll('packages'); await this.unpackWheels(); });
    await this.stage('speech', () => this.fetchAll('speech'));
    await this.stage('voices', () => this.fetchAll('voices'));
    await this.stage('hearing', () => this.fetchAll('hearing'));
    await this.stage('finish', () => this.finish());
  }

  private marker(step: VoiceInstallStep): string { return join(this.root, 'steps', `${step}.done`); }
  private async stage(step: VoiceInstallStep, work: () => Promise<void>): Promise<void> {
    this.step = step;
    const started = Date.now();
    const marked = await readFile(this.marker(step), 'utf8').catch(() => '');
    if (marked === VOICE_MANIFEST_ID && step !== 'speech' && step !== 'voices' && step !== 'hearing') {
      for (const file of VOICE_FILES.filter(row => row.step === step)) this.done.set(file.to, file.bytes);
      logger.info({ evt: 'voice.install', step }, `voice install: ${VOICE_INSTALL_STEP_NAMES[step]}: already done`);
      return;
    }
    logger.info({ evt: 'voice.install', step }, `voice install: ${VOICE_INSTALL_STEP_NAMES[step]}`);
    await work();
    await mkdir(join(this.root, 'steps'), { recursive: true });
    await writeFile(this.marker(step), VOICE_MANIFEST_ID);
    logger.info({ evt: 'voice.install', step, ms: Date.now() - started }, `voice install: ${VOICE_INSTALL_STEP_NAMES[step]}: done`);
  }

  private async fetchAll(step: PinnedFile['step']): Promise<void> {
    for (const file of VOICE_FILES.filter(row => row.step === step)) {
      const path = join(this.root, file.to);
      if (await alreadyPinned(file, path)) { this.done.set(file.to, file.bytes); continue; }
      const started = Date.now();
      const { resumedFrom } = await downloadPinned(file, path, { fetcher: this.opts.fetcher, progress: bytes => { this.current = bytes; } });
      this.current = 0; this.done.set(file.to, file.bytes);
      logger.info({ evt: 'voice.install', step, file: file.to, host: new URL(file.url).hostname, bytes: file.bytes, resumedFrom, ms: Date.now() - started }, 'voice install: file checked');
    }
  }

  private async unpackPython(): Promise<void> {
    const dir = join(this.root, 'python');
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await (this.opts.runner ?? run)(windowsTar(), ['-xf', join(this.root, PYTHON_ZIP), '-C', dir]);
    // The embeddable Python reads its search path from its ._pth file only: add Nakama's own site-packages to it.
    const pth = (await readdir(dir)).find(name => /^python\d+\._pth$/.test(name));
    if (!pth) throw new Error('the embeddable Python has no ._pth file');
    const lines = (await readFile(join(dir, pth), 'utf8')).split(/\r?\n/);
    if (!lines.includes('Lib\\site-packages')) await writeFile(join(dir, pth), [...lines.filter(Boolean).filter(line => !line.startsWith('#')), 'Lib\\site-packages', ''].join('\r\n'));
    await mkdir(installPaths(this.root).site, { recursive: true });
  }

  private async unpackWheels(): Promise<void> {
    const paths = installPaths(this.root);
    await rm(paths.site, { recursive: true, force: true });
    const wheels = VOICE_FILES.filter(file => file.step === 'packages').map(file => join(this.root, file.to));
    const out = await (this.opts.runner ?? run)(paths.python, ['-I', '-B', join(this.runtime, 'unpack.py'), paths.site, ...wheels]);
    logger.info({ evt: 'voice.install', step: 'packages', wheels: wheels.length, unpacked: out.trim().split('\n').length }, 'voice install: packages unpacked');
  }

  private async finish(): Promise<void> {
    const paths = installPaths(this.root);
    // The runtime proves itself: the workers' imports load from Nakama's own folder, offline.
    const check = await (this.opts.runner ?? run)(paths.python, ['-I', '-B', '-c',
      'import sys; sys.path.insert(0, sys.argv[1]); import local_only; local_only.install(); import torch, numpy, pocket_tts, sherpa_onnx; print(torch.__version__, numpy.__version__, sherpa_onnx.__file__.startswith(sys.argv[2]))',
      this.runtime, paths.site]);
    logger.info({ evt: 'voice.install', step: 'finish', imports: check.trim() }, 'voice install: runtime checked');
    const receipt: InstallReceipt = { schema: 1, manifest: VOICE_MANIFEST_ID, completedAt: new Date().toISOString() };
    await writeFile(paths.receipt, JSON.stringify(receipt, null, 2));
    // The downloads were Nakama's own scratch: the unpacked runtime and the models stay.
    await rm(join(this.root, 'downloads'), { recursive: true, force: true });
    logger.info({ evt: 'voice.install', root: this.root }, 'voice install: installed; Nakama now speaks and listens from its own folder');
    this.opts.onInstalled?.();
  }
}
