/** Verifies the short-lived session token the browser obtains from
 * `POST /api/printing/agent/session-token` and passes as its auth message (spec §5's "request
 * signing" + "short-lived authentication tokens"). Verification happens entirely with the cached
 * public key from `pairing.ts` — no backend round-trip per print, which is what makes offline
 * printing possible (spec §13) while still cryptographically proving the browser's claim came from
 * a real, currently-authenticated session for THIS agent's device.
 *
 * Matches `backend/app/modules/printing/service.py`'s signing exactly (RSA + SHA-512 +
 * PKCS#1 v1.5 over the raw JSON payload bytes). */

import { createVerify } from 'node:crypto';
import type { SessionTokenPayload } from './types.js';

export type TokenFailureReason = 'malformed' | 'signature' | 'device' | 'expired' | 'not_yet_valid';

export class TokenVerificationError extends Error {
  constructor(
    message: string,
    readonly reason: TokenFailureReason | 'not_paired' | 'no_key' | 'tenant' = 'malformed',
  ) {
    super(message);
  }
}

export interface VerifiedSession {
  deviceId: string;
  tenantId: string;
  userId: string;
}

/** Tolerance for residual clock drift after the server-clock offset has been applied (the HTTP
 * `Date` header the offset is learned from only has one-second resolution, plus network latency). */
export const CLOCK_LEEWAY_SECONDS = 30;

/** `token`/`signature` are the two base64 fields the session-token endpoint returns verbatim.
 * `expectedDeviceId` is this agent's own paired device id — a token minted for any other device
 * (even a legitimately signed one for the same tenant) is refused, which is what makes revoking a
 * device in BillIQ actually cut that agent off. `nowMs` is "now" on the *server's* clock (see
 * AgentConfig.serverClockOffsetMs). */
export function verifySessionToken(
  token: unknown,
  signature: unknown,
  publicKeyPem: string,
  expectedDeviceId: string,
  nowMs: number = Date.now(),
): VerifiedSession {
  if (typeof token !== 'string' || typeof signature !== 'string' || !token || !signature) {
    throw new TokenVerificationError('Malformed session token.', 'malformed');
  }
  const json = Buffer.from(token, 'base64').toString('utf8');
  let isValid = false;
  try {
    const verifier = createVerify('RSA-SHA512');
    verifier.update(json);
    verifier.end();
    isValid = verifier.verify(publicKeyPem, Buffer.from(signature, 'base64'));
  } catch {
    // An unparseable cached key lands here too — treated as a signature failure so the caller's
    // refresh-the-key-and-retry path gets a chance to fix it.
    isValid = false;
  }
  if (!isValid) throw new TokenVerificationError('Session token signature is invalid.', 'signature');

  let payload: SessionTokenPayload;
  try {
    payload = JSON.parse(json) as SessionTokenPayload;
  } catch {
    throw new TokenVerificationError('Malformed session token.', 'malformed');
  }
  if (
    typeof payload?.device_id !== 'string' ||
    typeof payload.tenant_id !== 'string' ||
    typeof payload.user_id !== 'string' ||
    typeof payload.expires_at !== 'number' ||
    typeof payload.issued_at !== 'number'
  ) {
    throw new TokenVerificationError('Malformed session token.', 'malformed');
  }
  if (payload.device_id !== expectedDeviceId) {
    throw new TokenVerificationError('Session token was not issued for this device.', 'device');
  }
  // expires_at/issued_at are Unix seconds, per the backend's session-token endpoint.
  const nowSeconds = nowMs / 1000;
  if (payload.expires_at + CLOCK_LEEWAY_SECONDS < nowSeconds) {
    throw new TokenVerificationError('Session token has expired.', 'expired');
  }
  if (payload.issued_at - CLOCK_LEEWAY_SECONDS > nowSeconds) {
    throw new TokenVerificationError('Session token is not valid yet (check this computer\'s clock).', 'not_yet_valid');
  }
  return { deviceId: payload.device_id, tenantId: payload.tenant_id, userId: payload.user_id };
}
