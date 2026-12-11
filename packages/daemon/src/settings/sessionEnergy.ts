/**
 * The session's energy (the one-brain path): ONE value with ONE setter. The streamer changes the
 * companion's energy two ways, by the Settings control and by asking the companion aloud, and both end here. Every
 * `companionPrefs` a renderer is sent reads its energy through `over`, so a renderer that reconnects mid-stream is
 * told the energy in force and is not snapped back to the saved default.
 *
 * It lives as long as the daemon: a spoken request is a mood for this stream, and never rewrites the saved setting.
 * The saved setting stays the default a fresh start begins from, and a Settings save of the energy takes the word
 * back to it (`set(null)`).
 *
 * Two facts, kept apart on purpose: the session's PREFERENCE (`set`, and an energy the
 * renderer took through `follow`), which is the only one `over` lays on what a renderer is told; and the engine's MOOD
 * in force (`follow`'s `mood`: a scene hold such as BRB's included), which is what a page shows. A hold therefore
 * never becomes what a reconnecting renderer is told, so it never outlives its scene, and a renderer stating back the
 * value it was told is no change. Nothing here sends to a renderer: `onChange` feeds `companion.live` only.
 *
 * "any" (B3) is a session energy too: the body reports it while it picks its own level, and a page shows it. It is no
 * level, so `over` never lays it on what a renderer is told: a reconnect keeps the saved level and the body picks on.
 */
import { ANY_ENERGY, type CompanionPreferences, isSessionEnergy, type SessionEnergyName } from './companionPrefs.js';

export class SessionEnergy {
  /** The energy in force for this session; null = the saved setting (and under it, the profile) decides. */
  private value: SessionEnergyName | null = null;
  /** The engine's mood in force as the body last reported it; null = no body, or unknown. */
  private mood: SessionEnergyName | null = null;

  /**
   * The one setter. A name that is not an energy is refused and nothing changes; null gives the word back to the
   * saved setting, which is what a Settings save that carries an energy calls (`server/routes/settings.ts`): the
   * control's word is the saved value itself, also when it is set to the value it already shows.
   */
  set(energy: unknown): boolean {
    if (energy !== null && !isSessionEnergy(energy)) return false;
    const next = energy as SessionEnergyName | null;
    if (next === this.value) return true;
    this.changed(() => { this.value = next; });
    return true;
  }

  /**
   * The body's one energy report (`CompanionBody`'s `onEnergy`): `taken` (an energy the renderer accepted, from the
   * brain or a mapped scene) becomes the preference; `mood` is what is in force now. A name that is not an energy is
   * read as unknown (null), never kept.
   */
  follow(report: { mood: unknown; taken: unknown }): void {
    const known = (e: unknown): SessionEnergyName | null => (isSessionEnergy(e) ? e : null);
    const taken = known(report.taken), mood = known(report.mood);
    this.changed(() => { if (taken) this.value = taken; this.mood = mood; });
  }

  /** Apply one write, then tell the listeners once if what a page shows changed. */
  private changed(write: () => void): void {
    const before = this.current();
    write();
    const after = this.current();
    if (after !== before) for (const listener of this.listeners) listener(after);
  }

  /** What a page's energy row shows: the engine's mood in force, else the session's preference; null = the saved setting decides. */
  current(): SessionEnergyName | null {
    return this.mood ?? this.value;
  }

  /** Told on a real change only (a repeat or a refused name tells no one). Returns the unsubscribe. */
  onChange(listener: (energy: SessionEnergyName | null) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private readonly listeners = new Set<(energy: SessionEnergyName | null) => void>();

  /** The saved prefs with the session's PREFERENCE laid over them (never the mood, never `any`): what a renderer is sent. */
  over(prefs: CompanionPreferences): CompanionPreferences {
    return this.value && this.value !== ANY_ENERGY ? { ...prefs, energy: this.value } : prefs;
  }
}
