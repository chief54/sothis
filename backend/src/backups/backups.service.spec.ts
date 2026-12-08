import { EventEmitter } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { put, del, get } from '@vercel/blob';
import { BackupsService } from './backups.service';

jest.mock('@vercel/blob', () => ({
  put: jest.fn(),
  del: jest.fn().mockResolvedValue(undefined),
  get: jest.fn(),
}));
jest.mock('node:fs/promises', () => ({
  ...jest.requireActual('node:fs/promises'),
  mkdir: jest.fn().mockResolvedValue(undefined),
  unlink: jest.fn().mockResolvedValue(undefined),
  writeFile: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), createReadStream: jest.fn() }));

function setup(opts: { blobToken?: string } = {}) {
  const prisma: any = {
    tenantBackup: {
      create: jest.fn().mockResolvedValue({ id: 'b1' }),
      update: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    tenant: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 't1', name: 'Acme', code: 'ACME-1' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1' }]) },
    employee: { findMany: jest.fn().mockResolvedValue([{ id: 'e1' }, { id: 'e2' }]) },
    department: { findMany: jest.fn().mockResolvedValue([]) },
    position: { findMany: jest.fn().mockResolvedValue([]) },
    leaveType: { findMany: jest.fn().mockResolvedValue([]) },
    leaveBalance: { findMany: jest.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    workSchedule: { findMany: jest.fn().mockResolvedValue([]) },
    shift: { findMany: jest.fn().mockResolvedValue([]) },
    attendanceRecord: { findMany: jest.fn().mockResolvedValue([]) },
    overtimeRecord: { findMany: jest.fn().mockResolvedValue([]) },
    salaryStructure: { findMany: jest.fn().mockResolvedValue([]) },
    employeeCompensation: { findMany: jest.fn().mockResolvedValue([]) },
    payrollPeriod: { findMany: jest.fn().mockResolvedValue([]) },
    payroll: { findMany: jest.fn().mockResolvedValue([]) },
    payslip: { findMany: jest.fn().mockResolvedValue([]) },
    payment: { findMany: jest.fn().mockResolvedValue([]) },
    employeeDocument: { findMany: jest.fn().mockResolvedValue([]) },
    auditLog: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'uploads.directory') return 'uploads/employee-documents';
      if (key === 'storage.blobToken') return opts.blobToken;
      return undefined;
    }),
  };
  const service = new BackupsService(prisma, audit as never, config as never);
  return { service, prisma, audit };
}

afterEach(() => jest.clearAllMocks());

describe('BackupsService.create', () => {
  it('snapshots every declared table, excludes passwordHash, and writes to local disk when no blob token is set', async () => {
    const { service, prisma, audit } = setup();

    await service.create('t1', 'u1', 'MANUAL');

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.not.objectContaining({ passwordHash: true, mfaSecret: true }),
      }),
    );
    expect(writeFile).toHaveBeenCalledTimes(1);
    const [, buffer] = (writeFile as jest.Mock).mock.calls[0];
    const written = JSON.parse(buffer.toString());
    expect(written.employees).toHaveLength(2);
    expect(written.users).toHaveLength(1);
    expect(written.meta).toEqual(expect.objectContaining({ tenantId: 't1', tenantName: 'Acme' }));

    expect(prisma.tenantBackup.update).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: expect.objectContaining({
        status: 'SUCCESS',
        blobUrl: null,
        tableCounts: expect.objectContaining({ employees: 2, users: 1 }),
      }),
    });
    expect(put).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', action: 'backup.created' }),
    );
  });

  it('uploads to Vercel Blob instead of disk when a blob token is configured', async () => {
    const { service, prisma } = setup({ blobToken: 'tok' });
    (put as jest.Mock).mockResolvedValue({ url: 'https://blob.example/t1/b1.json' });

    await service.create('t1', 'u1', 'MANUAL');

    expect(put).toHaveBeenCalledWith(
      't1/b1.json',
      expect.any(Buffer),
      expect.objectContaining({ contentType: 'application/json', token: 'tok' }),
    );
    expect(writeFile).not.toHaveBeenCalled();
    expect(prisma.tenantBackup.update).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: expect.objectContaining({ status: 'SUCCESS', blobUrl: 'https://blob.example/t1/b1.json' }),
    });
  });

  it('marks the backup FAILED, audits the failure, and rethrows when a table query fails', async () => {
    const { service, prisma, audit } = setup();
    prisma.employee.findMany.mockRejectedValue(new Error('db down'));

    await expect(service.create('t1', 'u1', 'MANUAL')).rejects.toThrow('db down');

    expect(prisma.tenantBackup.update).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: expect.objectContaining({ status: 'FAILED', error: 'db down' }),
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'backup.failed' }),
    );
  });

  it('prunes stored content for backups past the retention window', async () => {
    const { service, prisma } = setup();
    prisma.tenantBackup.findMany.mockResolvedValue([
      { id: 'old1', key: 't1/old1.json', blobUrl: null },
      { id: 'old2', key: null, blobUrl: 'https://blob.example/t1/old2.json' },
    ]);

    await service.create('t1', 'u1', 'MANUAL');

    expect(unlink).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith('https://blob.example/t1/old2.json', expect.anything());
    expect(prisma.tenantBackup.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['old1', 'old2'] } },
    });
  });
});

describe('BackupsService.runScheduled', () => {
  it('backs up every active, non-archived tenant and counts successes and failures', async () => {
    const { service, prisma } = setup();
    prisma.tenant.findMany.mockResolvedValue([{ id: 't1' }, { id: 't2' }]);
    jest
      .spyOn(service, 'create')
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce(new Error('boom'));

    const result = await service.runScheduled();

    expect(prisma.tenant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { isActive: true, archivedAt: null } }),
    );
    expect(result).toEqual({ tenants: 2, succeeded: 1, failed: 1 });
  });
});

describe('BackupsService.download', () => {
  it('rejects a backup that does not exist or never succeeded', async () => {
    const { service, prisma } = setup();
    prisma.tenantBackup.findFirst.mockResolvedValue(null);
    await expect(service.download('t1', 'missing')).rejects.toThrow('Backup not found');
  });

  it('streams local-disk content', async () => {
    const { service, prisma } = setup();
    prisma.tenantBackup.findFirst.mockResolvedValue({ key: 't1/b1.json', blobUrl: null });
    const fakeStream = new EventEmitter();
    (createReadStream as jest.Mock).mockReturnValue(fakeStream);

    const promise = service.download('t1', 'b1');
    // Let the pending findFirst() microtask resolve before the stream's
    // 'open' listener is attached, so the emit below actually lands.
    await new Promise((resolve) => setImmediate(resolve));
    fakeStream.emit('open');
    const result = await promise;

    expect(result.key).toBe('t1/b1.json');
    expect(result.stream).toBe(fakeStream);
  });

  it('fetches private blob content by URL using the blob token', async () => {
    const { service, prisma } = setup({ blobToken: 'tok' });
    prisma.tenantBackup.findFirst.mockResolvedValue({
      key: 't1/b1.json',
      blobUrl: 'https://blob.example/t1/b1.json',
    });
    const stream = new ReadableStream();
    (get as jest.Mock).mockResolvedValue({ stream, blob: {} });

    const result = await service.download('t1', 'b1');
    expect(result.key).toBe('t1/b1.json');
    expect(get).toHaveBeenCalledWith('https://blob.example/t1/b1.json', {
      access: 'private',
      token: 'tok',
    });
  });

  it('rejects when the private blob is missing from storage', async () => {
    const { service, prisma } = setup({ blobToken: 'tok' });
    prisma.tenantBackup.findFirst.mockResolvedValue({
      key: 't1/b1.json',
      blobUrl: 'https://blob.example/t1/b1.json',
    });
    (get as jest.Mock).mockResolvedValue(null);

    await expect(service.download('t1', 'b1')).rejects.toThrow('Backup content is missing');
  });
});

describe('BackupsService.list', () => {
  it('scopes to the tenant and orders newest first', async () => {
    const { service, prisma } = setup();
    await service.list('t1');
    expect(prisma.tenantBackup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenantId: 't1' }, orderBy: { createdAt: 'desc' } }),
    );
  });
});
