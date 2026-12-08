import { Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BackupTrigger } from '@prisma/client';
import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import * as path from 'node:path';
import { put, del, get } from '@vercel/blob';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

/** Backups beyond this many (per tenant) have their content deleted; the oldest go first. */
const RETAIN_PER_TENANT = 30;
/** A backup is a point-in-time snapshot, not a full history — cap the audit trail it carries. */
const AUDIT_LOG_ROWS = 2000;

/**
 * Exports a tenant's HR/payroll data to a single JSON file, stored outside
 * the primary database (Vercel Blob in production, local disk in dev) the
 * same way EmployeeDocumentsService stores uploads — so restoring from a
 * backup never depends on the database that might be the thing that needs
 * restoring.
 *
 * Deliberately a flat export of each table's own rows rather than a deep
 * relational graph: every row already carries the foreign keys it needs,
 * and a flat shape is what an operator actually reloads with. passwordHash
 * and mfaSecret/mfaBackupCodes are never exported — a backup must not
 * become a second place credentials can leak from.
 */
@Injectable()
export class BackupsService implements OnModuleInit {
  private readonly logger = new Logger(BackupsService.name);
  private readonly root: string;
  private readonly blobToken?: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    const uploadsDir = config.get<string>('uploads.directory')!;
    const base = path.isAbsolute(uploadsDir) ? uploadsDir : path.join(process.cwd(), uploadsDir);
    this.root = path.resolve(path.join(base, '..', 'backups'));
    this.blobToken = config.get<string>('storage.blobToken') || undefined;
  }

  async onModuleInit() {
    if (!this.blobToken) {
      await mkdir(this.root, { recursive: true });
    }
  }

  list(tenantId: string) {
    return this.prisma.tenantBackup.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        status: true,
        trigger: true,
        sizeBytes: true,
        tableCounts: true,
        error: true,
        createdAt: true,
        completedAt: true,
      },
    });
  }

  async create(tenantId: string, actorUserId: string | null, trigger: BackupTrigger) {
    const record = await this.prisma.tenantBackup.create({
      data: { tenantId, trigger, createdById: actorUserId },
    });

    try {
      const { buffer, tableCounts } = await this.snapshot(tenantId);
      const key = `${tenantId}/${record.id}.json`;
      const blobUrl = this.blobToken ? await this.writeBlob(key, buffer) : await this.writeLocal(key, buffer);

      const completed = await this.prisma.tenantBackup.update({
        where: { id: record.id },
        data: {
          status: 'SUCCESS',
          key,
          blobUrl,
          sizeBytes: buffer.length,
          tableCounts,
          completedAt: new Date(),
        },
      });

      await this.audit.record({
        tenantId,
        actorUserId,
        action: 'backup.created',
        resourceType: 'TenantBackup',
        resourceId: record.id,
        metadata: { trigger, sizeBytes: buffer.length, tableCounts },
      });

      await this.prune(tenantId);
      return completed;
    } catch (e) {
      const message = (e as Error).message;
      this.logger.error(`Backup ${record.id} for tenant ${tenantId} failed: ${message}`);
      await this.prisma.tenantBackup.update({
        where: { id: record.id },
        data: { status: 'FAILED', error: message, completedAt: new Date() },
      });
      await this.audit.record({
        tenantId,
        actorUserId,
        action: 'backup.failed',
        resourceType: 'TenantBackup',
        resourceId: record.id,
        metadata: { trigger, error: message },
      });
      throw e;
    }
  }

  /** Every non-archived tenant, once a day — called from the Cron Job route. */
  async runScheduled() {
    const tenants = await this.prisma.tenant.findMany({
      where: { isActive: true, archivedAt: null },
      select: { id: true },
    });
    let succeeded = 0;
    let failed = 0;
    for (const t of tenants) {
      try {
        await this.create(t.id, null, 'SCHEDULED');
        succeeded++;
      } catch {
        failed++; // already logged and recorded as a FAILED row in create()
      }
    }
    return { tenants: tenants.length, succeeded, failed };
  }

  async download(tenantId: string, id: string): Promise<{ key: string; stream: ReadStream | Readable }> {
    const backup = await this.prisma.tenantBackup.findFirst({
      where: { id, tenantId, status: 'SUCCESS' },
    });
    if (!backup) throw new NotFoundException('Backup not found');

    if (backup.blobUrl) {
      // Blobs are stored private (access: 'private' in writeBlob) — a backup
      // is a full HR/payroll export, so it must never be fetchable by a bare
      // URL, only through this authorized, scope-checked route.
      const result = await get(backup.blobUrl, { access: 'private', token: this.blobToken });
      if (!result || !result.stream) throw new NotFoundException('Backup content is missing');
      return { key: backup.key!, stream: Readable.fromWeb(result.stream as never) };
    }

    const full = this.resolveKey(backup.key!);
    const stream = createReadStream(full);
    await new Promise<void>((resolve, reject) => {
      stream.once('open', () => resolve());
      stream.once('error', () => reject(new NotFoundException('Backup content is missing')));
    });
    return { key: backup.key!, stream };
  }

  // ---- snapshot -----------------------------------------------------------

  private async snapshot(tenantId: string) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const [
      users,
      employees,
      departments,
      positions,
      leaveTypes,
      leaveBalances,
      leaveRequests,
      workSchedules,
      shifts,
      attendanceRecords,
      overtimeRecords,
      salaryStructures,
      employeeCompensations,
      payrollPeriods,
      payrolls,
      payslips,
      payments,
      employeeDocuments,
      auditLogs,
    ] = await Promise.all([
      // passwordHash, mfaSecret, mfaBackupCodes are never exported.
      this.prisma.user.findMany({
        where: { tenantId },
        select: {
          id: true,
          email: true,
          status: true,
          mfaEnabled: true,
          lastLoginAt: true,
          createdAt: true,
        },
      }),
      this.prisma.employee.findMany({
        where: { tenantId },
        include: { contact: true, emergencyContacts: true, compensations: true },
      }),
      this.prisma.department.findMany({ where: { tenantId } }),
      this.prisma.position.findMany({ where: { tenantId } }),
      this.prisma.leaveType.findMany({ where: { tenantId } }),
      this.prisma.leaveBalance.findMany({ where: { tenantId } }),
      this.prisma.leaveRequest.findMany({ where: { tenantId } }),
      this.prisma.workSchedule.findMany({ where: { tenantId } }),
      this.prisma.shift.findMany({ where: { tenantId } }),
      this.prisma.attendanceRecord.findMany({ where: { tenantId } }),
      this.prisma.overtimeRecord.findMany({ where: { tenantId } }),
      this.prisma.salaryStructure.findMany({ where: { tenantId } }),
      this.prisma.employeeCompensation.findMany({ where: { tenantId } }),
      this.prisma.payrollPeriod.findMany({ where: { tenantId } }),
      this.prisma.payroll.findMany({
        where: { tenantId },
        include: { items: true, allowances: true, deductions: true },
      }),
      this.prisma.payslip.findMany({ where: { tenantId } }),
      this.prisma.payment.findMany({ where: { tenantId } }),
      // Metadata only — the binary file content lives in object storage
      // already and is out of scope for this JSON snapshot.
      this.prisma.employeeDocument.findMany({
        where: { tenantId, deletedAt: null },
        select: {
          id: true,
          employeeId: true,
          type: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          expiryDate: true,
          uploadedAt: true,
        },
      }),
      this.prisma.auditLog.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: AUDIT_LOG_ROWS,
      }),
    ]);

    const tables = {
      users,
      employees,
      departments,
      positions,
      leaveTypes,
      leaveBalances,
      leaveRequests,
      workSchedules,
      shifts,
      attendanceRecords,
      overtimeRecords,
      salaryStructures,
      employeeCompensations,
      payrollPeriods,
      payrolls,
      payslips,
      payments,
      employeeDocuments,
      auditLogs,
    };
    const data = {
      meta: { tenantId, tenantName: tenant.name, tenantCode: tenant.code, generatedAt: new Date().toISOString() },
      ...tables,
    };
    const tableCounts = Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.length]));
    return { buffer: Buffer.from(JSON.stringify(data)), tableCounts };
  }

  // ---- storage --------------------------------------------------------------

  private async writeBlob(key: string, buffer: Buffer): Promise<string> {
    const { url } = await put(key, buffer, {
      // Private: a backup is a full HR/payroll export, never safe to leave
      // reachable by a bare URL — see the matching `get()` call in download().
      access: 'private',
      contentType: 'application/json',
      token: this.blobToken,
      addRandomSuffix: true,
    });
    return url;
  }

  private async writeLocal(key: string, buffer: Buffer): Promise<null> {
    const full = this.resolveKey(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, buffer);
    return null;
  }

  private resolveKey(key: string) {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new NotFoundException('Backup not found');
    return full;
  }

  /** Deletes the stored content and record for every backup past the retention count, oldest first. */
  private async prune(tenantId: string) {
    const stale = await this.prisma.tenantBackup.findMany({
      where: { tenantId, status: 'SUCCESS' },
      orderBy: { createdAt: 'desc' },
      skip: RETAIN_PER_TENANT,
      select: { id: true, key: true, blobUrl: true },
    });
    for (const b of stale) {
      if (b.blobUrl) await del(b.blobUrl, { token: this.blobToken }).catch(() => {});
      else if (b.key) await unlink(this.resolveKey(b.key)).catch(() => {});
    }
    if (stale.length) {
      await this.prisma.tenantBackup.deleteMany({ where: { id: { in: stale.map((b) => b.id) } } });
    }
  }
}
