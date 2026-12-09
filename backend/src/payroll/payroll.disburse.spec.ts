import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PayrollService } from './payroll.service';

function setup() {
  const prisma: any = {
    payrollPeriod: { findFirst: jest.fn() },
    payroll: { findMany: jest.fn() },
    employeeBankAccount: { update: jest.fn().mockResolvedValue({}) },
    payment: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn((arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const notifications = { create: jest.fn().mockResolvedValue(undefined) };
  const intelligence = {};
  const paystack = {
    createTransferRecipient: jest.fn(),
    initiateBulkTransfer: jest.fn(),
  };
  const service = new PayrollService(prisma, audit as never, notifications as never, intelligence as never, paystack as never);
  return { service, prisma, audit, paystack };
}

function approvedPayroll(overrides: Partial<any> = {}) {
  return {
    id: 'pr1',
    netPay: 1500,
    employee: {
      firstName: 'Ama',
      lastName: 'Darko',
      bankAccount: {
        id: 'ba1',
        accountName: 'Ama Darko',
        accountNumber: '0123456789',
        bankCode: '058',
        paystackRecipientCode: 'RCP_123',
      },
    },
    ...overrides,
  };
}

afterEach(() => jest.clearAllMocks());

describe('PayrollService.disbursePeriod', () => {
  it('throws if the period does not exist for this tenant', async () => {
    const { service, prisma } = setup();
    prisma.payrollPeriod.findFirst.mockResolvedValue(null);

    await expect(service.disbursePeriod({ tenantId: 't1', periodId: 'p1', actorUserId: 'u1' })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('throws if there are no APPROVED payroll records in the period', async () => {
    const { service, prisma } = setup();
    prisma.payrollPeriod.findFirst.mockResolvedValue({ id: 'p1', name: 'December 2026' });
    prisma.payroll.findMany.mockResolvedValue([]);

    await expect(service.disbursePeriod({ tenantId: 't1', periodId: 'p1', actorUserId: 'u1' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('throws if none of the approved employees have a bank account on file', async () => {
    const { service, prisma } = setup();
    prisma.payrollPeriod.findFirst.mockResolvedValue({ id: 'p1', name: 'December 2026' });
    prisma.payroll.findMany.mockResolvedValue([
      approvedPayroll({ employee: { firstName: 'Ama', lastName: 'Darko', bankAccount: null } }),
    ]);

    await expect(service.disbursePeriod({ tenantId: 't1', periodId: 'p1', actorUserId: 'u1' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('skips employees with no bank account but still disburses the rest', async () => {
    const { service, prisma, paystack } = setup();
    prisma.payrollPeriod.findFirst.mockResolvedValue({ id: 'p1', name: 'December 2026' });
    prisma.payroll.findMany.mockResolvedValue([
      approvedPayroll(),
      approvedPayroll({
        id: 'pr2',
        employee: { firstName: 'Kofi', lastName: 'Mensah', bankAccount: null },
      }),
    ]);
    paystack.initiateBulkTransfer.mockImplementation(async (transfers: any[]) =>
      transfers.map((t) => ({ reference: t.reference, transferCode: 'TRF_1', status: 'success' })),
    );

    const result = await service.disbursePeriod({ tenantId: 't1', periodId: 'p1', actorUserId: 'u1' });

    expect(result.skippedNoBankAccount).toEqual(['Kofi Mensah']);
    expect(result.queued).toBe(1);
    expect(result.failedToQueue).toBe(0);
    expect(prisma.payment.create).toHaveBeenCalledTimes(1);
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ payrollId: 'pr1', status: 'PENDING', method: 'BANK_TRANSFER' }),
      }),
    );
  });

  it('creates a transfer recipient first when one is not yet cached, then uses it', async () => {
    const { service, prisma, paystack } = setup();
    prisma.payrollPeriod.findFirst.mockResolvedValue({ id: 'p1', name: 'December 2026' });
    prisma.payroll.findMany.mockResolvedValue([
      approvedPayroll({
        employee: {
          firstName: 'Ama',
          lastName: 'Darko',
          bankAccount: {
            id: 'ba1',
            accountName: 'Ama Darko',
            accountNumber: '0123456789',
            bankCode: '058',
            paystackRecipientCode: null,
          },
        },
      }),
    ]);
    paystack.createTransferRecipient.mockResolvedValue('RCP_NEW');
    paystack.initiateBulkTransfer.mockImplementation(async (transfers: any[]) =>
      transfers.map((t) => ({ reference: t.reference, transferCode: 'TRF_1', status: 'success' })),
    );

    await service.disbursePeriod({ tenantId: 't1', periodId: 'p1', actorUserId: 'u1' });

    expect(paystack.createTransferRecipient).toHaveBeenCalledWith({
      name: 'Ama Darko',
      accountNumber: '0123456789',
      bankCode: '058',
    });
    expect(prisma.employeeBankAccount.update).toHaveBeenCalledWith({
      where: { id: 'ba1' },
      data: { paystackRecipientCode: 'RCP_NEW' },
    });
    const [[bulkTransferArg]] = paystack.initiateBulkTransfer.mock.calls;
    expect(bulkTransferArg[0].recipientCode).toBe('RCP_NEW');
  });

  it('marks a Payment FAILED when Paystack rejects a transfer at submission time, without throwing', async () => {
    const { service, prisma, paystack } = setup();
    prisma.payrollPeriod.findFirst.mockResolvedValue({ id: 'p1', name: 'December 2026' });
    prisma.payroll.findMany.mockResolvedValue([approvedPayroll()]);
    paystack.initiateBulkTransfer.mockImplementation(async (transfers: any[]) =>
      transfers.map((t) => ({ reference: t.reference, transferCode: null, status: 'failed' })),
    );

    const result = await service.disbursePeriod({ tenantId: 't1', periodId: 'p1', actorUserId: 'u1' });

    expect(result.queued).toBe(0);
    expect(result.failedToQueue).toBe(1);
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) }),
    );
  });
});
