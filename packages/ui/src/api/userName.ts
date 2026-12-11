import { daemonHttpUrl } from '../lib/daemon.ts';

async function send(path: string, body: unknown): Promise<unknown> {
  const res = await fetch(daemonHttpUrl(path), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const b = (await res.json()) as { error?: string; message?: string };
      detail = b.message ?? b.error ?? detail;
    } catch {
      /* keep the status text */
    }
    throw new Error(detail);
  }
  return res.json();
}

/** What the companion calls the user (`PUT /api/settings/user-name`); empty or null clears it, and every
 *  persona's brief then uses the neutral wording. */
export async function saveUserName(userName: string | null): Promise<void> {
  await send('/api/settings/user-name', { userName });
}

/** The persona the Overview's Start begins with (`PUT /api/settings/default-persona`); null = the first. */
export async function saveDefaultPersona(defaultPersona: string | null): Promise<string | null> {
  const body = (await send('/api/settings/default-persona', { defaultPersona })) as { defaultPersona: string | null };
  return body.defaultPersona;
}

/** The name field's text as it is stored: trimmed, and an empty field is null (the neutral wording). */
export function userNameFromField(text: string): string | null {
  const name = text.trim();
  return name === '' ? null : name;
}
