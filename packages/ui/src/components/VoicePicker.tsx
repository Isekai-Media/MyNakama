import { useEffect, useState } from 'react';
import type { AvatarConfig } from '../api/types.ts';
import { DEFAULT_POCKET_VOICE } from '../avatar/speech/voice.ts';
import { pocketCatalog, type PocketVoice } from '../avatar/speech/voiceSession.ts';
import { spokenVoice } from '@nakama/contracts/voice';

type VoiceCfg = NonNullable<AvatarConfig['voice']>;

const STOCK_GROUP = 'Pocket TTS';
const CUSTOM_GROUP = 'Custom';
const MISSING_SUFFIX = ' (missing)';
const SELECT_CLASS = 'px-2 py-1.5 rounded-md bg-surface-raised border border-line text-xs text-ink cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-50';

/** The persona's real stored voice; the default only when none is stored. Never rewritten for display. */
export function storedVoiceId(voice?: VoiceCfg): string { return voice?.voiceId || DEFAULT_POCKET_VOICE; }

interface VoiceGroups {
  /** The stock Pocket voices, in the library's order. */
  stock: PocketVoice[];
  /** The user's own profiles, shown in their own group. */
  custom: PocketVoice[];
  /** The selected id when the library no longer has it; null otherwise. */
  missing: string | null;
}

/**
 * The dropdown's rows: the catalog as read, stock and custom apart, plus the selected id when the
 * library lacks it. An empty catalog is still loading (or unreadable, which the caller reports), so
 * the selected id is shown plainly and nothing is called missing.
 */
export function voiceGroups(catalog: readonly PocketVoice[], selected: string): VoiceGroups {
  if (!catalog.length) return { stock: selected ? [{ id: selected, label: selected }] : [], custom: [], missing: null };
  return {
    stock: catalog.filter((v) => !v.custom),
    custom: catalog.filter((v) => v.custom),
    missing: selected && !catalog.some((v) => v.id === selected) ? selected : null,
  };
}

/** The plain line under the dropdown when the selected voice is gone from the library: what speaks instead. */
export function missingVoiceLine(catalog: readonly PocketVoice[], selected: string): string | null {
  const spoken = spokenVoice(catalog, selected, DEFAULT_POCKET_VOICE);
  if (!spoken?.missing) return null;
  return `“${selected}” is no longer in the Voice Library. Until you choose another voice, this is spoken with the default voice, ${spoken.voice.label}.`;
}

export interface PocketCatalogState { voices: PocketVoice[]; loading: boolean; error: string | null }

/** The Voice Library's Pocket voices, read once per mount from the daemon's catalog. */
export function usePocketCatalog(): PocketCatalogState {
  const [state, setState] = useState<PocketCatalogState>({ voices: [], loading: true, error: null });
  useEffect(() => {
    const controller = new AbortController();
    pocketCatalog(controller.signal)
      .then((result) => setState({ voices: result.voices, loading: false, error: null }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ voices: [], loading: false, error: error instanceof Error ? error.message : String(error) });
      });
    return () => controller.abort();
  }, []);
  return state;
}

/**
 * The one voice dropdown, for the persona editor and the Companion Studio alike: every voice the
 * Voice Library lists, the custom ones in a group labelled Custom, and a selected voice the library
 * no longer has shown as missing with a plain line. It never changes the value by itself.
 */
export function VoicePicker({ value, catalog, onChange, disabled = false }: {
  value: string;
  catalog: readonly PocketVoice[];
  onChange: (voiceId: string) => void;
  disabled?: boolean;
}) {
  const { stock, custom, missing } = voiceGroups(catalog, value);
  const line = missingVoiceLine(catalog, value);
  const option = (v: PocketVoice) => <option key={v.id} value={v.id}>{v.label}</option>;
  return (
    <>
      <select aria-label="Voice" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={SELECT_CLASS}>
        {missing && <option value={missing}>{`${missing}${MISSING_SUFFIX}`}</option>}
        {stock.length > 0 && <optgroup label={STOCK_GROUP}>{stock.map(option)}</optgroup>}
        {custom.length > 0 && <optgroup label={CUSTOM_GROUP}>{custom.map(option)}</optgroup>}
      </select>
      {line && <span role="status" className="text-xs text-attention">{line}</span>}
    </>
  );
}
