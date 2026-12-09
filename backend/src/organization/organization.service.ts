import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InvitationStatus, SecurityEventType, SecuritySeverity, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UpdateOrganizationDto } from './dto/update-organization.dto';
import { ArchiveOrganizationDto } from './dto/archive-organization.dto';

@Injectable()
export class OrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getProfile(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
    });
    if (!tenant) {
      throw new NotFoundException('Organization not found');
    }

    const [
      employeeCount,
      activeUserCount,
      departmentCount,
      pendingInvitationCount,
      roleBreakdown,
    ] = await Promise.all([
      this.prisma.employee.count({ where: { tenantId } }),
      this.prisma.user.count({
        where: { tenantId, status: UserStatus.ACTIVE },
      }),
      this.prisma.department.count({ where: { tenantId } }),
      this.prisma.accountInvitation.count({
        where: { tenantId, status: InvitationStatus.PENDING },
      }),
      this.prisma.role.findMany({
        where: { tenantId },
        select: {
          code: true,
          name: true,
          _count: { select: { userRoles: true } },
        },
        orderBy: { code: 'asc' },
      }),
    ]);

    return {
      id: tenant.id,
      name: tenant.name,
      code: tenant.code,
      isActive: tenant.isActive,
      archivedAt: tenant.archivedAt,
      archiveReason: tenant.archiveReason,
      timezone: tenant.timezone,
      logoUrl: tenant.logoUrl,
      createdAt: tenant.createdAt,
      security: {
        passwordMinLength: tenant.passwordMinLength,
        lockoutMaxAttempts: tenant.lockoutMaxAttempts,
        lockoutDurationMinutes: tenant.lockoutDurationMinutes,
        refreshTokenTtlDays: tenant.refreshTokenTtlDays,
      },
      stats: {
        employeeCount,
        activeUserCount,
        departmentCount,
        pendingInvitationCount,
        roleBreakdown: roleBreakdown.map((r) => ({
          code: r.code,
          name: r.name,
          userCount: r._count.userRoles,
        })),
      },
    };
  }

  async updateProfile(params: {
    tenantId: string;
    dto: UpdateOrganizationDto;
    actorUserId: string;
  }) {
    const existing = await this.prisma.tenant.findUnique({
      where: { id: params.tenantId },
    });
    if (!existing) {
      throw new NotFoundException('Organization not found');
    }

    const tenant = await this.prisma.tenant.update({
      where: { id: params.tenantId },
      data: params.dto,
    });

    await this.audit.record({
      tenantId: params.tenantId,
      actorUserId: params.actorUserId,
      action: 'organization.updated',
      resourceType: 'Tenant',
      resourceId: tenant.id,
      metadata: { changes: JSON.parse(JSON.stringify(params.dto)) },
    });

    return this.getProfile(params.tenantId);
  }

  /**
   * Organization exit: the tenant stops being usable (isActive=false,
   * every refresh token revoked, every live session cut off immediately —
   * see JwtStrategy), but nothing is deleted. All employee, payroll, leave
   * and attendance history stays in place and queryable, intact and
   * auditable, the way a real offboarding needs to work instead of a
   * destructive purge.
   */
  async archive(params: { tenantId: string; actorUserId: string; dto: ArchiveOrganizationDto }) {
    const { tenantId, actorUserId, dto } = params;

    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundException('Organization not found');
    if (!tenant.isActive) {
      throw new BadRequestException('Organization is already archived');
    }

    const actor = await this.prisma.user.findUnique({ where: { id: actorUserId } });
    if (!actor?.passwordHash || !(await argon2.verify(actor.passwordHash, dto.password))) {
      throw new UnauthorizedException('Password is incorrect.');
    }

    await this.prisma.$transaction([
      this.prisma.tenant.update({
        where: { id: tenantId },
        data: {
          isActive: false,
          archivedAt: new Date(),
          archivedByUserId: actorUserId,
          archiveReason: dto.reason,
        },
      }),
      this.prisma.refreshToken.updateMany({
        where: { tenantId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.audit.record({
      tenantId,
      actorUserId,
      action: 'organization.archived',
      resourceType: 'Tenant',
      resourceId: tenantId,
      metadata: { reason: dto.reason ?? null },
    });
    await this.audit.recordSecurityEvent({
      tenantId,
      type: SecurityEventType.UNUSUAL_ADMIN_ACTIVITY,
      severity: SecuritySeverity.HIGH,
      description: 'Organization was archived (exit/offboarding) — every session was signed out.',
      userId: actorUserId,
      metadata: { reason: dto.reason ?? null },
    });

    return this.getProfile(tenantId);
  }

  /**
   * Reactivates an archived organization. Platform-operator-only (see
   * PlatformAdminGuard): once archived, the tenant's own users can't log
   * back in to self-service this (AuthService.login and JwtStrategy both
   * refuse an inactive tenant, by design — that's what "archived" means),
   * so there is deliberately no tenant-scoped endpoint for this.
   */
  async unarchiveByCode(code: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { code: code.trim().toUpperCase() } });
    if (!tenant) throw new NotFoundException('Organization not found');
    if (tenant.isActive) throw new BadRequestException('Organization is not archived');

    const updated = await this.prisma.tenant.update({
      where: { id: tenant.id },
      data: { isActive: true, archivedAt: null, archivedByUserId: null, archiveReason: null },
    });

    await this.audit.record({
      tenantId: tenant.id,
      actorUserId: null,
      action: 'organization.unarchived',
      resourceType: 'Tenant',
      resourceId: tenant.id,
      metadata: {},
    });

    return { id: updated.id, code: updated.code, name: updated.name, isActive: updated.isActive };
  }
}
