/**
 * The voice a line is spoken in, and the catalog entry the panel sees. Pure and shared: the daemon
 * chooses with it at synthesis, and the panel says the same thing on the page (no runtime imports).
 */

export { spokenVoice } from '@nakama/contracts/voice';

/** A Pocket voice as the panel sees it. `custom` = a profile with its own reference clip, not a stock voice. */
interface CatalogVoice { id: string; label: string; license?: string; credit?: string; custom: boolean }

/** A voice marked noncommercial (a CC BY-NC licence of any variant, or the library's "(noncommercial)" label) is never
 *  ours to offer: Nakama is sold (the contract's built-in list already leaves cosette and jean out). */
export function isNoncommercial(voice: { label: string; license?: string }): boolean {
  return /(^|[^a-z])nc([^a-z]|$)/i.test(voice.license ?? '') || /non-?commercial/i.test(`${voice.license ?? ''} ${voice.label}`);
}

/** The voices Nakama may list and speak in, from any source (the Voice Library or its own install): every
 *  noncommercial one dropped. A persona whose stored voice is dropped keeps it stored and speaks in the default. */
export function shippableVoices<T extends { label: string; license?: string }>(voices: readonly T[]): T[] {
  return voices.filter((voice) => !isNoncommercial(voice));
}

/** A library voice for the panel: the reference clip's path stays in the daemon, only the fact of it leaves. */
export function catalogVoice(voice: { id: string; label: string; license?: string; credit?: string; reference: string | null }): CatalogVoice {
  const { reference, ...shown } = voice;
  return { ...shown, custom: reference !== null };
}

