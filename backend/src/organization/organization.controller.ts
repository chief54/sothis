import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrganizationService } from './organization.service';
import { UpdateOrganizationDto } from './dto/update-organization.dto';
import { ArchiveOrganizationDto } from './dto/archive-organization.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../common/decorators/permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PERMISSIONS } from '../rbac/permissions.constants';
import { AuthenticatedPrincipal } from '../common/interfaces/authenticated-request.interface';
import { Public } from '../common/decorators/public.decorator';
import { PlatformAdminGuard } from '../common/guards/platform-admin.guard';

@ApiTags('organization')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('organization')
export class OrganizationController {
  constructor(private readonly organizationService: OrganizationService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ORGANIZATION_MANAGE)
  @ApiOperation({ summary: 'Get organization profile and workforce stats' })
  getProfile(@CurrentUser() user: AuthenticatedPrincipal) {
    return this.organizationService.getProfile(user.tenantId);
  }

  @Patch()
  @RequirePermissions(PERMISSIONS.ORGANIZATION_MANAGE)
  @ApiOperation({
    summary: 'Update organization profile (name, timezone, logo)',
  })
  updateProfile(
    @Body() dto: UpdateOrganizationDto,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    return this.organizationService.updateProfile({
      tenantId: user.tenantId,
      dto,
      actorUserId: user.userId,
    });
  }

  @Post('archive')
  @RequirePermissions(PERMISSIONS.ORGANIZATION_MANAGE)
  @ApiOperation({
    summary:
      'Archive the organization (exit/offboarding): deactivates it and signs everyone out, keeping all data intact',
  })
  archive(@Body() dto: ArchiveOrganizationDto, @CurrentUser() user: AuthenticatedPrincipal) {
    return this.organizationService.archive({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      dto,
    });
  }
}

/**
 * Reactivating an archived organization can't be a tenant-scoped endpoint:
 * once archived, nobody in that tenant can log in to call it (see
 * OrganizationService.unarchiveByCode's docblock). This is the deliberate
 * out-of-band recovery path, locked behind a platform operator secret
 * instead of a tenant user's session — same shape as
 * PlatformBackupsController.
 */
@ApiTags('platform-organizations')
@ApiExcludeController()
@Controller('platform/organizations')
@Public()
@UseGuards(PlatformAdminGuard)
export class PlatformOrganizationsController {
  constructor(private readonly organizationService: OrganizationService) {}

  @Post(':code/unarchive')
  @ApiOperation({ summary: 'Reactivate an archived organization (platform operator only)' })
  unarchive(@Param('code') code: string) {
    return this.organizationService.unarchiveByCode(code);
  }
}
