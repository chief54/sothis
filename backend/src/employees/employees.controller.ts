import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { PermissionScope } from '@prisma/client';
import { EmployeesService } from './employees.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { QueryEmployeesDto } from './dto/query-employees.dto';
import { parseCsvToObjects } from './lib/csv';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../common/decorators/permissions.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { GrantedScope } from '../common/decorators/granted-scope.decorator';
import { PERMISSIONS } from '../rbac/permissions.constants';
import { ScopeService } from '../rbac/scope.service';
import { AuthenticatedPrincipal } from '../common/interfaces/authenticated-request.interface';

/** Mirrors the limits EmployeeDocumentsController applies to its uploads. */
const IMPORT_MULTER_LIMITS = {
  fileSize: 5 * 1024 * 1024,
  files: 1,
  fields: 2,
  fieldNameSize: 100,
  fieldSize: 1024,
  parts: 5,
};

@ApiTags('employees')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('employees')
export class EmployeesController {
  constructor(
    private readonly employeesService: EmployeesService,
    private readonly scopeService: ScopeService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.EMPLOYEE_READ)
  @ApiOperation({ summary: 'List employees (scoped by role: tenant / department / self)' })
  async list(
    @Query() query: QueryEmployeesDto,
    @CurrentUser() user: AuthenticatedPrincipal,
    @GrantedScope() scope?: PermissionScope,
  ) {
    const restriction = await this.scopeService.resolveScopeRestriction(user, scope);
    return this.employeesService.list(user.tenantId, query, restriction);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.EMPLOYEE_READ)
  async findOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedPrincipal,
    @GrantedScope() scope?: PermissionScope,
  ) {
    const restriction = await this.scopeService.resolveScopeRestriction(user, scope);
    return this.employeesService.findOne(user.tenantId, id, restriction);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.EMPLOYEE_CREATE)
  @ApiOperation({ summary: 'Create an employee record' })
  create(@Body() dto: CreateEmployeeDto, @CurrentUser() user: AuthenticatedPrincipal) {
    return this.employeesService.create({ tenantId: user.tenantId, dto, actorUserId: user.userId });
  }

  @Post('bulk-import')
  @RequirePermissions(PERMISSIONS.EMPLOYEE_CREATE)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Bulk-import employees from a CSV file (columns: firstName, lastName, email, phone, dateOfBirth, gender, departmentName, positionTitle, employmentType, startDate)',
  })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: IMPORT_MULTER_LIMITS }))
  async bulkImport(
    @UploadedFile() file: { buffer: Buffer; mimetype: string } | undefined,
    @CurrentUser() user: AuthenticatedPrincipal,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    const text = file.buffer.toString('utf-8');
    const rows = parseCsvToObjects(text);
    if (rows.length === 0) throw new BadRequestException('CSV has no data rows');
    if (rows.length > 1000) {
      throw new BadRequestException('CSV has too many rows (max 1000 per import)');
    }
    return this.employeesService.bulkImport({
      tenantId: user.tenantId,
      actorUserId: user.userId,
      rows,
    });
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.EMPLOYEE_UPDATE)
  @ApiOperation({ summary: 'Update an employee record' })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateEmployeeDto,
    @CurrentUser() user: AuthenticatedPrincipal,
    @GrantedScope() scope?: PermissionScope,
  ) {
    const restriction = await this.scopeService.resolveScopeRestriction(user, scope);
    return this.employeesService.update({
      tenantId: user.tenantId,
      id,
      dto,
      actorUserId: user.userId,
      restriction,
    });
  }
}
