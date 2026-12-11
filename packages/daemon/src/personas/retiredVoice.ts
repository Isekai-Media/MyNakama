/**
 * The one-time voice migration: a persona whose stored voice is a
 * retired engine id (`af_heart`-shaped, or a `web_*` OS voice) is rewritten ONCE to the Pocket voice
 * the streamer already hears, through the persona store. The daemon is the only writer; the studio never is.
 * A catalog that cannot be read, or that lacks the target, writes nothing and throws.
 */
import type { PersonaStore } from './store.js';

/** Retired ids: the old engine's catalog shape (`af_heart`, `bm_lewis`) and the OS `web_*` voices. */
const RETIRED_VOICE_ID = /^(?:[ab][fm]_|web_)/;
/** What the renderer's old swap played for every retired id, so nothing changes in the streamer's ear. */
export const MIGRATED_VOICE_ID = 'azelma';

interface VoiceMigration { persona: string; from: string; to: string }
interface RetiredVoiceDeps {
  store: Pick<PersonaStore, 'list' | 'update'>;
  /** The installed Pocket catalog (`VoiceService.catalog`). Read only when a retired id is found. */
  catalog: () => Promise<{ voices: ReadonlyArray<{ id: string }> }>;
  log: (migration: VoiceMigration) => void;
}

export class RetiredVoiceMigrationError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RetiredVoiceMigrationError';
  }
}

export async function migrateRetiredVoices({ store, catalog, log }: RetiredVoiceDeps): Promise<VoiceMigration[]> {
  const retired = (await store.list()).filter((p) => RETIRED_VOICE_ID.test(p.avatar?.voice?.voiceId ?? ''));
  if (!retired.length) return [];
  let ids: string[];
  try {
    ids = (await catalog()).voices.map((v) => v.id);
  } catch (cause) {
    throw new RetiredVoiceMigrationError('Pocket catalog unreadable; retired persona voices were not migrated', { cause });
  }
  if (!ids.includes(MIGRATED_VOICE_ID)) {
    throw new RetiredVoiceMigrationError(`Pocket catalog lacks ${MIGRATED_VOICE_ID}; retired persona voices were not migrated`);
  }
  const done: VoiceMigration[] = [];
  for (const persona of retired) {
    const from = persona.avatar.voice.voiceId!;
    await store.update(persona.id, { avatar: { ...persona.avatar, voice: { ...persona.avatar.voice, voiceId: MIGRATED_VOICE_ID } } });
    const migration = { persona: persona.id, from, to: MIGRATED_VOICE_ID };
    log(migration);
    done.push(migration);
  }
  return done;
}
