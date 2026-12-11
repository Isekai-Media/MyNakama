import type { FastifyInstance } from 'fastify';
import type { AvatarHub } from '../avatar/hub.js';
import type { SettingsStore } from '../settings/store.js';
import type { VoiceService } from './service.js';
import type { VoiceLibraryCause } from './library.js';
import { isVoiceMode, SILENT_REPLIES_MAX, VOICE_CONTROL_EVENTS, VOICE_CONTROL_ROUTE, type VoiceControlSnapshot, type VoiceMode } from './controlState.js';

/**
 * Why the Voice Library can't be used, or null when it is found and published. Read only; by default the service's own
 * discovery (`libraryCause`), so `library` and `cause` always come from one read.
 */
type LibraryProbe = () => Promise<VoiceLibraryCause | null>;

/** The snapshot's library fields from one probe: `cause` present exactly when `library` is false. */
function libraryFields(cause: VoiceLibraryCause | null): Pick<VoiceControlSnapshot, 'library' | 'cause'> {
  return cause === null ? { library: true } : { library: false, cause };
}
/** The state with its library fields replaced (a found library drops any old cause). */
function withLibrary(state: VoiceControlSnapshot, cause: VoiceLibraryCause | null): VoiceControlSnapshot {
  const { cause: _old, ...rest } = state;
  return { ...rest, ...libraryFields(cause) };
}

/**
 * The mode the hub runs (V1 speaks without a voice). With no library, `on` runs as `muted`: every reply goes to
 * the bubble as text on the renderer's text timing, and no line waits on audio that will never start. The streamer's
 * saved mode is never rewritten; a library found later restores it.
 */
function hubVoiceMode(mode: VoiceMode, library: boolean): VoiceMode {
  return !library && mode === 'on' ? 'muted' : mode;
}

/** One writer for module transitions; subscribers only receive snapshots, never issue commands. */
export class VoiceControl {
  private state: VoiceControlSnapshot;
  private listeners = new Set<(state: VoiceControlSnapshot) => void>();
  private changes: Promise<unknown> = Promise.resolve();
  private warmOwner: string | undefined;
  private closing = false;
  private unsubscribeText: () => void;
  constructor(private hub: AvatarHub, private settings: SettingsStore, private service: VoiceService, private probe: LibraryProbe = () => service.libraryCause()) {
    // Before the first probe the library counts as missing (nothing listens until `initialize` has read it).
    this.state = { mode: settings.voiceMode(), changing: false, error: null, replies: [], ...libraryFields('missing') };
    this.unsubscribeText = hub.subscribeSilentReplies(reply => {
      this.state = { ...this.state, replies: [...this.state.replies.filter(r => r.replyId !== reply.replyId), reply].slice(-SILENT_REPLIES_MAX) };
      this.publish();
    });
  }
  async initialize(): Promise<void> {
    this.state = withLibrary(this.state, await this.probe());
    this.hub.setVoiceMode(hubVoiceMode(this.state.mode, this.state.library));
    await this.service.setMode(this.state.mode);
  }
  /** Read the library again (a GET of the snapshot): one installed or removed since is picked up without a restart. */
  async refresh(): Promise<VoiceControlSnapshot> {
    const cause = await this.probe();
    if (cause !== (this.state.cause ?? null) && !this.closing) {
      this.state = withLibrary(this.state, cause);
      this.hub.setVoiceMode(hubVoiceMode(this.state.mode, this.state.library));
      this.publish();
    }
    return this.snapshot();
  }
  snapshot(): VoiceControlSnapshot { return { ...this.state, replies: [...this.state.replies] }; }
  subscribe(listener: (state: VoiceControlSnapshot) => void): () => void {
    this.listeners.add(listener); listener(this.snapshot());
    return () => { this.listeners.delete(listener); };
  }
  private publish(): void { const state = this.snapshot(); for (const listener of this.listeners) listener(state); }
  change(mode: VoiceMode): Promise<VoiceControlSnapshot> {
    const change = this.changes.catch(() => {}).then(async () => {
      if (this.closing) throw new Error('Voice control closed');
      // No library: nothing to warm (a warm would only fail); the line stays text until one is found.
      const warm = mode === 'on' && this.state.library && (this.state.mode === 'off' || this.state.error !== null);
      this.state = { ...this.state, changing: true, error: null }; this.publish();
      try {
        await this.settings.setVoiceMode(mode);
        if (this.closing) throw new Error('Voice control closed');
        this.hub.setVoiceMode(hubVoiceMode(mode, this.state.library));
        await this.service.setMode(mode);
        if (mode === 'off') this.warmOwner = undefined;
        if (warm) {
          if (this.warmOwner) await this.service.close(this.warmOwner);
          this.warmOwner = this.service.open();
          await this.service.warm(this.warmOwner, 'pocket');
        }
        this.state = { ...this.state, mode, changing: false };
      } catch (error) {
        this.state = { ...this.state, mode: this.service.currentMode, changing: false, error: error instanceof Error ? error.message : String(error) };
        this.publish(); throw error;
      }
      this.publish(); return this.snapshot();
    });
    this.changes = change;
    return change;
  }
  async dispose(): Promise<void> {
    this.closing = true;
    this.unsubscribeText(); this.listeners.clear();
    // Abort an in-flight warm before joining the transition, including on daemon shutdown.
    await this.service.stop();
    await this.changes.catch(() => {});
  }
}

export async function voiceControlRoutes(app: FastifyInstance, hub: AvatarHub, settings: SettingsStore, service: VoiceService, probe?: LibraryProbe): Promise<VoiceControl> {
  const control = new VoiceControl(hub, settings, service, probe);
  await control.initialize();
  app.addHook('onClose', () => control.dispose());
  app.get(VOICE_CONTROL_ROUTE, async () => control.refresh());
  app.put<{ Body: { mode?: unknown } }>(VOICE_CONTROL_ROUTE, async (req, reply) => {
    if (!isVoiceMode(req.body?.mode)) return reply.code(400).send({ error: 'Choose on, muted or off' });
    return control.change(req.body.mode);
  });
  app.get(VOICE_CONTROL_EVENTS, { websocket: true }, socket => {
    const unsubscribe = control.subscribe(state => {
      if (socket.readyState !== 1) return;
      if (socket.bufferedAmount > 1_000_000) { socket.close(1013, 'Voice control client too slow'); return; }
      socket.send(JSON.stringify(state));
    });
    socket.on('close', unsubscribe);
    socket.on('error', () => { unsubscribe(); socket.close(); });
  });
  return control;
}
