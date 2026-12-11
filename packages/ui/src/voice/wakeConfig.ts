/**
 * The wake settings, resolved into the gate's plain values (design D1/D6). The gate never sees
 * settings: this is the one place that reads them. `null` is wake off, the conversation's path as it was before wake
 * mode. The wake word is the persona's NAME; stored `words` and `general` are retired and ignored (2026-12-02).
 */
import { resolveWakeOn, type NakamaProfile, type WakeSettings } from '@nakama/contracts/settings';
import { getSettings } from '../api/settings.ts';
import { getPersona } from '../api/personas.ts';
import type { WakeGateConfig } from './wakeGate.ts';

/** `names`: the persona's name first, then its heard-as names (`wake.heardAs[personaId]`, typed by the streamer). */
export interface WakeConfig { names: string[] }
interface Persona { id: string; displayName: string }

/** `profile`: an unset switch is the profile's (`resolveWakeOn`: off on every profile until it is turned on). */
export function resolveWakeConfig(wake: WakeSettings | undefined, persona: Persona, profile?: NakamaProfile | null): WakeConfig | null {
  if (!wake || !resolveWakeOn(wake, profile) || !persona.displayName?.trim()) return null;
  return { names: [persona.displayName, ...(wake.heardAs?.[persona.id] ?? [])] };
}

/** The gate's own config from the plain values: the name, then its heard-as names. */
export function toGateConfig({ names }: WakeConfig): WakeGateConfig {
  const [name = '', ...heardAs] = names;
  return { name, heardAs };
}

interface WakeConfigSources {
  settings: () => Promise<{ settings: { conversation?: { wake?: WakeSettings }; profile?: NakamaProfile | null } }>;
  persona: (id: string) => Promise<Persona>;
}
const SOURCES: WakeConfigSources = { settings: () => getSettings(), persona: id => getPersona(id) };

/** For the persona the mic talks to, from the daemon. A daemon that cannot answer is wake off, never a refused mic. */
export async function loadWakeConfig(personaId: string, sources: WakeConfigSources = SOURCES): Promise<WakeConfig | null> {
  try {
    const { settings } = await sources.settings();
    const wake = settings.conversation?.wake ?? {};
    if (!resolveWakeOn(wake, settings.profile)) return null;
    return resolveWakeConfig(wake, await sources.persona(personaId), settings.profile);
  } catch { return null; }
}
