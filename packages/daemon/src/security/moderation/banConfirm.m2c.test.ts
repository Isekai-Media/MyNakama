/**
 * Security's M2c gate pin: a ban is confirmed by a dialog the SHELL shows, naming the target it is about to sign.
 * Copy unchanged to packages/daemon/src/security/moderation/banConfirm.m2c.test.ts on the M2c branch ONLY
 * (it is red on M2b by design: M2b lands without it, M2c does not).
 * Run: <junction>/packages/daemon/node_modules/.bin/vitest run --no-cache src/security/moderation/banConfirm.m2c.test.ts
 *
 * It reads the Rust source, because the dialog cannot be driven without a native window (tests send no OS input).
 * What it pins is the ORDER and the SOURCE of the text, so a page that sends confirmed:true cannot get a ban proof
 * without the streamer pressing a button that names the login Rust is about to sign.
 */
import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../../../../src-tauri/src/moderation_signer.rs', import.meta.url), 'utf8').split('#[cfg(test)]')[0]!;

it('sign_moderation is async, so a modal dialog never holds the IPC thread', () => {
  expect(source).toMatch(/pub\s+async\s+fn\s+sign_moderation/);
});

it('a ban shows a native confirm built from the validated request, before any MAC is computed', () => {
  expect(source).toMatch(/DialogExt/);
  const dialog = source.search(/blocking_show|\.confirm\(/);
  const mac = source.search(/Hmac::<Sha256>::new_from_slice/);
  expect(dialog).toBeGreaterThan(-1);
  expect(mac).toBeGreaterThan(-1);
  expect(dialog).toBeLessThan(mac);
  // The text names what is signed (the login for twitch/kick, the id for youtube), read from the request Rust validated.
  expect(source).toMatch(/targetName|targetId/);
  expect(source.slice(source.search(/DialogExt/))).toMatch(/ban/i);
});

it('a declined or dismissed dialog returns an error and never a proof; only one dialog may be open at a time', () => {
  expect(source).toMatch(/Mutex|try_lock|AtomicBool/); // one pending confirm, so a script cannot stack dialogs
  expect(source).toMatch(/Ban (was )?(declined|cancelled|canceled)|not confirmed/i);
});
