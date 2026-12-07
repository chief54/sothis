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
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    // Only the three decorators backed by real request data (@Body/@Query/
    // @Param) carry attacker-controlled text. 'custom' covers every
    // createParamDecorator-based param — @CurrentUser, @GrantedScope,
    // @UploadedFile — which are either already-trusted (set by a guard/
    // strategy after auth) or not a plain object at all (a Buffer, for an
    // uploaded file): walking those recursively would be wrong at best,
    // and for a multi-megabyte Buffer, would shred it into millions of
    // numeric object keys instead of leaving it a Buffer.
    if (metadata.type !== 'body' && metadata.type !== 'query' && metadata.type !== 'param') {
      return value;
    }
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
  if (Buffer.isBuffer(value)) {
    return value;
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
