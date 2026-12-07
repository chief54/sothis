import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from './timing-safe-equal';

/**
 * Guards an endpoint Vercel's own Cron Jobs call directly (see vercel.json's
 * "crons"). Vercel sends `Authorization: Bearer <CRON_SECRET>` on a
 * scheduled invocation — set CRON_SECRET to the same value in the project's
 * env vars. Fails closed (401) if CRON_SECRET is unset, so an unconfigured
 * deploy can never accidentally leave this route open.
 */
@Injectable()
export class CronGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const configured = this.config.get<string>('cronSecret');
    const request = context.switchToHttp().getRequest();
    const header: string | undefined = request.headers['authorization'];
    if (!configured || typeof header !== 'string' || !timingSafeEqual(header, `Bearer ${configured}`)) {
      throw new UnauthorizedException('Invalid or missing cron secret');
    }
    return true;
  }
}
