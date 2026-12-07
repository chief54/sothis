import type { IncomingMessage, ServerResponse } from 'http';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/create-app';

/**
 * Vercel serverless entrypoint. A function instance can be reused across
 * invocations (same container, warm start), so the Nest app — and its
 * Prisma connection — is built once and cached rather than per-request.
 */
let appPromise: Promise<INestApplication> | null = null;

async function getApp() {
  if (!appPromise) {
    appPromise = createApp()
      .then(async (app) => {
        await app.init();
        return app;
      })
      .catch((err) => {
        // A cold start can lose the race with a transient hiccup (e.g. the
        // database not yet warm) and reject here. Caching that rejection
        // would poison this container forever — every request replaying the
        // same crash until Vercel recycles it — so clear it and let the next
        // invocation take a fresh attempt instead.
        appPromise = null;
        throw err;
      });
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await getApp();
  const expressInstance = app.getHttpAdapter().getInstance();
  expressInstance(req, res);
}
