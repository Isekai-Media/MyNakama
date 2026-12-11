import { daemonHttpUrl } from '../lib/daemon.ts';

interface ClaudeMdResponse {
  path: string;
  content: string;
  exists: boolean;
}

export async function fetchClaudeMd(id: string, signal?: AbortSignal): Promise<ClaudeMdResponse> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}/claudemd`), {
    signal,
  });
  if (!res.ok) throw new Error(`claudemd ${res.status}`);
  return (await res.json()) as ClaudeMdResponse;
}

export async function saveClaudeMd(id: string, content: string): Promise<{ ok: boolean; path: string }> {
  const res = await fetch(daemonHttpUrl(`/api/personas/${encodeURIComponent(id)}/claudemd`), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content }),
  });
  if (!res.ok) throw new Error(`claudemd save ${res.status}`);
  return (await res.json()) as { ok: boolean; path: string };
}

/** The heading the new-persona flow writes the personality under, in the persona's notes. Draft wording. */
export const PERSONALITY_HEADING = '## Personality (how you talk; written by the person who made you)';

/**
 * The notes with the personality added as its own section, after whatever is already there (the user block Nakama
 * writes, kept byte for byte). The notes file is the persona's start-up brief, so the brain reads this once, at On.
 */
export function withPersonalitySection(content: string, personality: string): string {
  const section = `${PERSONALITY_HEADING}\n${personality}\n`;
  const rest = content.replace(/\s+$/, '');
  return rest ? `${rest}\n\n${section}` : section;
}

/** The new-persona flow's one notes write: read the persona's notes, add the personality, write them back. */
export async function savePersonality(id: string, personality: string): Promise<void> {
  const current = await fetchClaudeMd(id);
  await saveClaudeMd(id, withPersonalitySection(current.content, personality));
}
