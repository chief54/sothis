import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EmployeeOwnedScopeRestriction } from '../rbac/scope.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { QueryEmployeesDto } from './dto/query-employees.dto';
import { BulkImportRowDto } from './dto/bulk-import-row.dto';

export interface BulkImportRowResult {
  row: number;
  success: boolean;
  employeeId?: string;
  employeeCode?: string;
  error?: string;
}

/**
 * Re-exported for backwards compatibility with existing imports in this
 * module — the canonical definition now lives in ScopeService alongside
 * the resolver that produces it, so every module shares one type instead
 * of each defining its own (identical, but easy to let drift) shape.
 */
export type EmployeeScopeRestriction = EmployeeOwnedScopeRestriction;

const EMPLOYEE_LIST_SELECT = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  employmentType: true,
  employmentStatus: true,
  startDate: true,
  department: { select: { id: true, name: true } },
  position: { select: { id: true, title: true } },
} satisfies Prisma.EmployeeSelect;

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async generateEmployeeCode(tenantId: string): Promise<string> {
    const count = await this.prisma.employee.count({ where: { tenantId } });
    const next = count + 1;
    return `EMP-${String(next).padStart(5, '0')}`;
  }

  private buildScopeWhere(restriction?: EmployeeScopeRestriction): Prisma.EmployeeWhereInput {
    if (!restriction) return {};
    if (restriction.onlyEmployeeId) return { id: restriction.onlyEmployeeId };
    if (restriction.departmentId) return { departmentId: restriction.departmentId };
    return {};
  }

  async list(tenantId: string, query: QueryEmployeesDto, restriction?: EmployeeScopeRestriction) {
    const where: Prisma.EmployeeWhereInput = {
      tenantId,
      ...this.buildScopeWhere(restriction),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.positionId ? { positionId: query.positionId } : {}),
      ...(query.status ? { employmentStatus: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { email: { contains: query.search, mode: 'insensitive' } },
              { employeeCode: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, items] = await this.prisma.$transaction([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        select: EMPLOYEE_LIST_SELECT,
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      items,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  async findOne(tenantId: string, id: string, restriction?: EmployeeScopeRestriction) {
    // IMPORTANT: `id` is already fixed to the requested record here, so an
    // OWN-scope restriction must be checked as an equality guard rather
    // than spread into the where clause — spreading `{ id: onlyEmployeeId }`
    // after `id` would silently override the caller-requested id instead
    // of rejecting a mismatch, which would let a self-service employee
    // fetch (or, via callers like employee-documents, act on) ANY employee
    // record by id as long as their own employee record exists.
    if (restriction?.onlyEmployeeId && restriction.onlyEmployeeId !== id) {
      throw new NotFoundException('Employee not found');
    }
    const employee = await this.prisma.employee.findFirst({
      where: {
        id,
        tenantId,
        ...(restriction?.departmentId ? { departmentId: restriction.departmentId } : {}),
      },
      include: {
        department: { select: { id: true, name: true } },
        position: { select: { id: true, title: true } },
        manager: { select: { id: true, firstName: true, lastName: true } },
        contact: true,
        emergencyContacts: true,
        directReports: { select: { id: true, firstName: true, lastName: true } },
        user: { select: { id: true, status: true, lastLoginAt: true } },
      },
    });
    if (!employee) throw new NotFoundException('Employee not found');
    return employee;
  }

  async create(params: { tenantId: string; dto: CreateEmployeeDto; actorUserId: string }) {
    const { dto } = params;
    const employeeCode = await this.generateEmployeeCode(params.tenantId);

    try {
      const employee = await this.prisma.employee.create({
        data: {
          tenantId: params.tenantId,
          employeeCode,
          firstName: dto.firstName,
          lastName: dto.lastName,
          email: dto.email.trim().toLowerCase(),
          phone: dto.phone,
          dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined,
          gender: dto.gender,
          departmentId: dto.departmentId,
          positionId: dto.positionId,
          managerId: dto.managerId,
          employmentType: dto.employmentType,
          startDate: new Date(dto.startDate),
          ...(dto.contact ? { contact: { create: dto.contact } } : {}),
          ...(dto.emergencyContacts?.length
            ? { emergencyContacts: { create: dto.emergencyContacts } }
            : {}),
        },
        include: { department: true, position: true },
      });

      await this.audit.record({
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        action: 'employee.created',
        resourceType: 'Employee',
        resourceId: employee.id,
        metadata: { employeeCode: employee.employeeCode, email: employee.email },
      });

      return employee;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An employee with this email already exists.');
      }
      throw error;
    }
  }

  /**
   * Imports many employee records from parsed CSV rows (header→value
   * objects). Each row is validated and created independently — one bad
   * row (missing field, unknown department, duplicate email) is reported
   * and skipped rather than rolling back the whole file, so a 400-row
   * import with 3 typos still lands the other 397.
   */
  async bulkImport(params: {
    tenantId: string;
    actorUserId: string;
    rows: Record<string, string>[];
  }): Promise<{ results: BulkImportRowResult[]; imported: number; failed: number }> {
    const { tenantId, actorUserId, rows } = params;
    const results: BulkImportRowResult[] = [];

    const departments = await this.prisma.department.findMany({
      where: { tenantId },
      select: { id: true, name: true },
    });
    const positions = await this.prisma.position.findMany({
      where: { tenantId },
      select: { id: true, title: true },
    });
    const departmentByName = new Map(departments.map((d) => [d.name.trim().toLowerCase(), d.id]));
    const positionByTitle = new Map(positions.map((p) => [p.title.trim().toLowerCase(), p.id]));

    for (let i = 0; i < rows.length; i++) {
      const rowNumber = i + 2; // +1 for the header row, +1 for 1-indexing
      const raw = rows[i];

      try {
        const dto = plainToInstance(BulkImportRowDto, {
          firstName: raw.firstName,
          lastName: raw.lastName,
          email: raw.email,
          phone: raw.phone || undefined,
          dateOfBirth: raw.dateOfBirth || undefined,
          gender: raw.gender || undefined,
          departmentName: raw.departmentName || raw.department || undefined,
          positionTitle: raw.positionTitle || raw.position || undefined,
          employmentType: raw.employmentType,
          startDate: raw.startDate,
        });
        const errors = await validate(dto);
        if (errors.length > 0) {
          const message = errors
            .map((e) => Object.values(e.constraints ?? {}).join('; '))
            .join('; ');
          results.push({ row: rowNumber, success: false, error: message });
          continue;
        }

        let departmentId: string | undefined;
        if (dto.departmentName) {
          departmentId = departmentByName.get(dto.departmentName.trim().toLowerCase());
          if (!departmentId) {
            results.push({
              row: rowNumber,
              success: false,
              error: `Unknown department "${dto.departmentName}"`,
            });
            continue;
          }
        }

        let positionId: string | undefined;
        if (dto.positionTitle) {
          positionId = positionByTitle.get(dto.positionTitle.trim().toLowerCase());
          if (!positionId) {
            results.push({
              row: rowNumber,
              success: false,
              error: `Unknown position "${dto.positionTitle}"`,
            });
            continue;
          }
        }

        const employee = await this.create({
          tenantId,
          actorUserId,
          dto: {
            firstName: dto.firstName,
            lastName: dto.lastName,
            email: dto.email,
            phone: dto.phone,
            dateOfBirth: dto.dateOfBirth,
            gender: dto.gender,
            departmentId,
            positionId,
            employmentType: dto.employmentType,
            startDate: dto.startDate,
          },
        });

        results.push({
          row: rowNumber,
          success: true,
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
        });
      } catch (error) {
        const message =
          error instanceof ConflictException
            ? error.message
            : error instanceof Error
              ? error.message
              : 'Unknown error';
        results.push({ row: rowNumber, success: false, error: message });
      }
    }

    const imported = results.filter((r) => r.success).length;

    await this.audit.record({
      tenantId,
      actorUserId,
      action: 'employee.bulk_imported',
      resourceType: 'Employee',
      resourceId: tenantId,
      metadata: { imported, failed: results.length - imported, totalRows: rows.length },
    });

    return { results, imported, failed: results.length - imported };
  }

  async update(params: {
    tenantId: string;
    id: string;
    dto: UpdateEmployeeDto;
    actorUserId: string;
    restriction?: EmployeeScopeRestriction;
  }) {
    const existing = await this.findOne(params.tenantId, params.id, params.restriction);
    const { dto } = params;

    try {
      const employee = await this.prisma.employee.update({
        where: { id: existing.id },
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          email: dto.email ? dto.email.trim().toLowerCase() : undefined,
          phone: dto.phone,
          dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined,
          gender: dto.gender,
          departmentId: dto.departmentId,
          positionId: dto.positionId,
          managerId: dto.managerId,
          employmentType: dto.employmentType,
          employmentStatus: dto.employmentStatus,
          startDate: dto.startDate ? new Date(dto.startDate) : undefined,
          endDate: dto.endDate ? new Date(dto.endDate) : undefined,
          ...(dto.contact
            ? {
                contact: {
                  upsert: {
                    create: dto.contact,
                    update: dto.contact,
                  },
                },
              }
            : {}),
        },
        include: { department: true, position: true, contact: true },
      });

      if (dto.emergencyContacts) {
        await this.prisma.emergencyContact.deleteMany({ where: { employeeId: employee.id } });
        if (dto.emergencyContacts.length > 0) {
          await this.prisma.emergencyContact.createMany({
            data: dto.emergencyContacts.map((c) => ({ ...c, employeeId: employee.id })),
          });
        }
      }

      await this.audit.record({
        tenantId: params.tenantId,
        actorUserId: params.actorUserId,
        action:
          dto.employmentStatus && dto.employmentStatus !== existing.employmentStatus
            ? 'employee.status_changed'
            : 'employee.updated',
        resourceType: 'Employee',
        resourceId: employee.id,
        metadata: { changes: JSON.parse(JSON.stringify({ ...dto, emergencyContacts: undefined })) },
      });

      return employee;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An employee with this email already exists.');
      }
      throw error;
    }
  }
}
