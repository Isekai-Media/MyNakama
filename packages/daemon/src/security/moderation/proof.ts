/**
 * The signed proof: what the desk shell signs, and the one-shot check of it. The secret lives only in
 * the shell and the gate's memory, so the persona's process can't make one.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ModerationRefusal } from '../../stream/chat/moderationLog.js';
import type { ModerationProof } from '@nakama/contracts/security';
export type { ModerationProof } from '@nakama/contracts/security';

const MODERATION_SIGNING_VERSION = 'nakama-moderation-v1';
/** A proof lives this long at most, however far out it claims to. */
const MAX_PROOF_LIFE_MS = 10_000;
const MAX_NONCE_CHARS = 128;
const SIG_SHAPE = /^[0-9a-f]{64}$/;

export type Fields = Record<string, unknown>;

export function asFields(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {};
}

/**
 * The exact text signed, UTF-8, for the shell's signer: `JSON.stringify` of this array, with an absent
 * field as null. Every field that can change what runs is in it. The vector is in `gateRules.test.ts`.
 */
function signedText(request: Fields, nonce: string, expiresAt: number): string {
  return JSON.stringify([
    MODERATION_SIGNING_VERSION,
    request.action,
    request.platform,
    request.targetId,
    request.targetName,
    request.durationSec,
    request.confirmed,
    request.reason,
    request.messageId,
    request.broadcastId,
    nonce,
    expiresAt,
  ]);
}

function hmacHex(secret: Uint8Array, text: string): string {
  return createHmac('sha256', secret).update(text, 'utf8').digest('hex');
}

/** The desk's signer. Here for the tests and the contract; in production the shell holds the secret. */
export function signModeration(
  secret: Uint8Array,
  request: unknown,
  { nonce, expiresAt }: { nonce: string; expiresAt: number },
): ModerationProof {
  return { nonce, expiresAt, sig: hmacHex(secret, signedText(asFields(request), nonce, expiresAt)) };
}

function isProofShaped(proof: Fields): proof is Fields & { nonce: string; expiresAt: number; sig: string } {
  return (
    typeof proof.nonce === 'string' &&
    proof.nonce.length > 0 &&
    proof.nonce.length <= MAX_NONCE_CHARS &&
    Number.isSafeInteger(proof.expiresAt) &&
    typeof proof.sig === 'string' &&
    SIG_SHAPE.test(proof.sig)
  );
}

function sameHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Checks a proof and spends its nonce: the refusal for a bad one, or null once it is valid and spent. */
export function createProofSpender(now: () => number) {
  /** Spent nonces until their proof expires; an expired proof is refused on its own. */
  const spent = new Map<string, number>();

  return (secret: Uint8Array, request: Fields, proof: unknown): ModerationRefusal | null => {
    if (proof === undefined || proof === null) return 'no_proof';
    const fields = asFields(proof);
    if (!isProofShaped(fields)) return 'bad_signature';
    if (!sameHex(fields.sig, hmacHex(secret, signedText(request, fields.nonce, fields.expiresAt)))) return 'bad_signature';
    const at = now();
    if (at >= fields.expiresAt || fields.expiresAt - at > MAX_PROOF_LIFE_MS) return 'expired';
    for (const [nonce, expiresAt] of spent) if (at >= expiresAt) spent.delete(nonce);
    if (spent.has(fields.nonce)) return 'replayed';
    spent.set(fields.nonce, fields.expiresAt);
    return null;
  };
}
