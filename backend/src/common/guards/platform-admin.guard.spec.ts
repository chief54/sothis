import { UnauthorizedException } from '@nestjs/common';
import { PlatformAdminGuard } from './platform-admin.guard';

function contextWith(headers: Record<string, string | undefined>): any {
  return {
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  };
}

describe('PlatformAdminGuard', () => {
  it('rejects when PLATFORM_ADMIN_SECRET is not configured, even with a matching header', () => {
    const guard = new PlatformAdminGuard({ get: () => undefined } as never);
    expect(() => guard.canActivate(contextWith({ authorization: 'Bearer anything' }))).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects a missing Authorization header', () => {
    const guard = new PlatformAdminGuard({ get: () => 'secret' } as never);
    expect(() => guard.canActivate(contextWith({}))).toThrow(UnauthorizedException);
  });

  it('rejects a wrong secret', () => {
    const guard = new PlatformAdminGuard({ get: () => 'secret' } as never);
    expect(() => guard.canActivate(contextWith({ authorization: 'Bearer wrong' }))).toThrow(
      UnauthorizedException,
    );
  });

  it('accepts the correct bearer secret', () => {
    const guard = new PlatformAdminGuard({ get: () => 'secret' } as never);
    expect(guard.canActivate(contextWith({ authorization: 'Bearer secret' }))).toBe(true);
  });
});
