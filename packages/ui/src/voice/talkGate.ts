import { activePersona } from '@nakama/contracts/personas';
import type { CliInfo } from '../api/avatar.ts';
import type { PersonaConfig } from '../api/types.ts';

/** Same selection as daemon composition, using only modules actually reported by /api/clis. */
export function talkPersona(clis: readonly CliInfo[], personas: readonly PersonaConfig[]) {
  const modules = clis.filter(cli => cli.role === 'main').flatMap(cli => {
    const persona = personas.find(persona => persona.id === cli.personaId);
    return persona ? [{ state: cli.state, persona }] : [];
  });
  // The public UI type omits some daemon-only defaults. This shared selector reads
  // only state, id and avatar.enabled, all present in the public projection.
  const selected = activePersona(modules as Parameters<typeof activePersona>[0]);
  return selected ? modules.find(module => module.persona.id === selected.id) : undefined;
}
