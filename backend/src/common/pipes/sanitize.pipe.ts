import { Injectable, PipeTransform, ArgumentMetadata } from '@nestjs/common';
import sanitizeHtml from 'sanitize-html';

/**
 * Strips HTML/script markup from every string value in the request body,
 * query and route params before validation runs. Blocks stored/reflected
 * XSS from any free-text field (names, descriptions, leave comments, etc.)
 * without needing each DTO to opt in individually.
 *
 * Credential-shaped fields are passed through untouched — sanitizing (and
 * trimming) a password, token or MFA code would silently corrupt it and
 * lock users out, for a field that is never rendered as HTML anyway.
 */
const EXEMPT_KEYS = new Set([
  'password',
  'newpassword',
  'oldpassword',
  'currentpassword',
  'confirmpassword',
  'passwordhash',
  'token',
  'refreshtoken',
  'accesstoken',
  'code',
  'otp',
  'otpcode',
  'totp',
  'totpcode',
  'mfacode',
  'backupcode',
  'secret',
  'signature',
]);

@Injectable()
export class SanitizePipe implements PipeTransform {
  transform(value: unknown, _metadata: ArgumentMetadata): unknown {
    return sanitize(value);
  }
}

function sanitize(value: unknown, key?: string): unknown {
  if (typeof value === 'string') {
    if (key && EXEMPT_KEYS.has(key.toLowerCase())) return value;
    return sanitizeHtml(value, { allowedTags: [], allowedAttributes: {} }).trim();
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitize(item, key));
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(value)) {
      out[k] = sanitize(val, k);
    }
    return out;
  }
  return value;
}
