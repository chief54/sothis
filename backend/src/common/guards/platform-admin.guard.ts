import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from './timing-safe-equal';

/**
 * Guards platform-operator routes that must keep working even against a
 * tenant no ordinary user can reach anymore — e.g. reactivating an archived
 * organization, where the tenant's own login is deliberately blocked (see
 * JwtStrategy and AuthService.login's tenant.isActive checks). There is no
 * tenant-scoped session to check here, so this is a constant-time shared
 * secret, same pattern as CronGuard but a separate value (least privilege:
 * a leaked cron secret should never be able to reactivate a tenant). Fails
 * closed (401) if the secret is unset, so an unconfigured deploy can never
 * accidentally leave this route open.
 */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const configured = this.config.get<string>('platformAdminSecret');
    const request = context.switchToHttp().getRequest();
    const header: string | undefined = request.headers['authorization'];
    if (!configured || typeof header !== 'string' || !timingSafeEqual(header, `Bearer ${configured}`)) {
      throw new UnauthorizedException('Invalid or missing platform admin secret');
    }
    return true;
  }
}
