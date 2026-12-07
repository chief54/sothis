import * as crypto from 'crypto';

/**
 * Constant-time string comparison for shared-secret guards (e.g. CronGuard).
 * A plain `===` short-circuits on the first mismatched byte, leaking how
 * many leading characters of the guess were correct through response
 * timing — exactly the side channel this function exists to close.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  // crypto.timingSafeEqual throws on mismatched lengths, so pad rather than
  // short-circuit — a length check up front would itself leak length.
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, Buffer.alloc(bufA.length));
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}
