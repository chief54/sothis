export default () => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '3000', 10),
  databaseUrl: process.env.DATABASE_URL,

  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    accessExpiresIn: process.env.ACCESS_TOKEN_EXPIRES_IN ?? '15m',
    refreshExpiresInDays: parseInt(
      process.env.REFRESH_TOKEN_EXPIRES_IN_DAYS ?? '7',
      10,
    ),
  },

  security: {
    lockoutMaxAttempts: parseInt(
      process.env.ACCOUNT_LOCKOUT_MAX_ATTEMPTS ?? '5',
      10,
    ),
    lockoutMinutes: parseInt(process.env.ACCOUNT_LOCKOUT_MINUTES ?? '15', 10),
    invitationExpiresInDays: parseInt(
      process.env.INVITATION_EXPIRES_IN_DAYS ?? '7',
      10,
    ),
  },

  urls: {
    frontend: process.env.FRONTEND_URL ?? 'http://localhost:5173',
    api: process.env.API_URL ?? 'http://localhost:3000',
    corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim()),
  },

  sentryDsn: process.env.SENTRY_DSN ?? '',

  throttle: {
    ttlSeconds: parseInt(process.env.THROTTLE_TTL_SECONDS ?? '60', 10),
    limit: parseInt(process.env.THROTTLE_LIMIT ?? '100', 10),
    loginLimit: parseInt(process.env.LOGIN_THROTTLE_LIMIT ?? '10', 10),
  },

  uploads: {
    // Absolute or process-relative directory where uploaded employee
    // documents are stored. Never served as static files — always
    // streamed through an authorized, scope-checked controller route
    // (spec section 46: no predictable public URLs).
    directory: process.env.UPLOADS_DIR ?? 'uploads/employee-documents',
    maxFileSizeBytes: parseInt(
      process.env.UPLOAD_MAX_FILE_SIZE_BYTES ?? `${10 * 1024 * 1024}`, // 10MB
      10,
    ),
  },

  // Shared secret Vercel's own Cron Jobs send as `Authorization: Bearer
  // <...>` to trigger the nightly backup run — see CronGuard.
  cronSecret: process.env.CRON_SECRET ?? '',

  // Shared secret for platform-level operator actions that must work even
  // against an archived (exited) tenant — e.g. reactivating one. Deliberately
  // separate from cronSecret (least privilege: a leaked cron secret should
  // never be able to reactivate a tenant) — see PlatformAdminGuard.
  platformAdminSecret: process.env.PLATFORM_ADMIN_SECRET ?? '',

  storage: {
    // Unset in local dev -> BackupsService falls back to local disk.
    blobToken: process.env.BLOB_READ_WRITE_TOKEN ?? '',
  },

  paystack: {
    // Secret key for Paystack's Transfers API (bulk salary disbursement).
    // Unset -> PaystackService refuses to call out, rather than silently
    // no-op'ing a money-movement request.
    secretKey: process.env.PAYSTACK_SECRET_KEY ?? '',
  },
});
