import type { PersonaCommand, PersonaConfig } from '../../personas/types.js';

/**
 * Match a chat message against a persona's commands. A message matches a
 * command when it equals the trigger or starts with `trigger + space`
 * (so "!about" and "!about pls" match, "!aboutus" does not). Case-insensitive.
 * The first enabled matching command wins.
 */
export function matchCommand(persona: PersonaConfig, message: string): PersonaCommand | null {
  const msg = message.trim().toLowerCase();
  if (!msg) return null;
  for (const cmd of persona.commands ?? []) {
    if (!cmd.enabled) continue;
    const trigger = cmd.trigger.trim().toLowerCase();
    if (!trigger) continue;
    if (msg === trigger || msg.startsWith(`${trigger} `)) return cmd;
  }
  return null;
}
