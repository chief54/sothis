import { PaystackWebhookService } from './paystack-webhook.service';

function setup() {
  const prisma: any = {
    payment: { findFirst: jest.fn(), update: jest.fn() },
    payroll: { update: jest.fn() },
    $transaction: jest.fn((arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const notifications = { create: jest.fn().mockResolvedValue(undefined) };
  const service = new PaystackWebhookService(prisma, audit as never, notifications as never);
  return { service, prisma, audit, notifications };
}

afterEach(() => jest.clearAllMocks());

describe('PaystackWebhookService.handleEvent', () => {
  it('ignores an event with no reference', async () => {
    const { service, prisma } = setup();
    await service.handleEvent({ event: 'transfer.success', data: {} });
    expect(prisma.payment.findFirst).not.toHaveBeenCalled();
  });

  it('ignores an event whose reference matches no known Payment', async () => {
    const { service, prisma } = setup();
    prisma.payment.findFirst.mockResolvedValue(null);
    await service.handleEvent({ event: 'transfer.success', data: { reference: 'unknown-ref' } });
    expect(prisma.payment.update).not.toHaveBeenCalled();
  });

  it('on transfer.success: marks the Payment COMPLETED, the Payroll PAID, and notifies the employee', async () => {
    const { service, prisma, audit, notifications } = setup();
    prisma.payment.findFirst.mockResolvedValue({
      id: 'p1',
      tenantId: 't1',
      payrollId: 'pr1',
      status: 'PENDING',
      payroll: { employee: { userId: 'u1' } },
    });

    await service.handleEvent({ event: 'transfer.success', data: { reference: 'payroll-pr1-1' } });

    expect(prisma.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'p1' }, data: expect.objectContaining({ status: 'COMPLETED' }) }),
    );
    expect(prisma.payroll.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'pr1' }, data: expect.objectContaining({ status: 'PAID' }) }),
    );
    expect(notifications.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1' }));
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'payroll.disbursement.succeeded' }),
    );
  });

  it('on transfer.success: is a no-op if the Payment is already COMPLETED (idempotent on duplicate webhook delivery)', async () => {
    const { service, prisma } = setup();
    prisma.payment.findFirst.mockResolvedValue({
      id: 'p1',
      tenantId: 't1',
      payrollId: 'pr1',
      status: 'COMPLETED',
      payroll: { employee: { userId: 'u1' } },
    });

    await service.handleEvent({ event: 'transfer.success', data: { reference: 'payroll-pr1-1' } });

    expect(prisma.payment.update).not.toHaveBeenCalled();
    expect(prisma.payroll.update).not.toHaveBeenCalled();
  });

  it('on transfer.failed: marks the Payment FAILED with the failure reason, and does not touch the Payroll', async () => {
    const { service, prisma, audit } = setup();
    prisma.payment.findFirst.mockResolvedValue({
      id: 'p1',
      tenantId: 't1',
      payrollId: 'pr1',
      status: 'PENDING',
      payroll: { employee: { userId: 'u1' } },
    });

    await service.handleEvent({
      event: 'transfer.failed',
      data: { reference: 'payroll-pr1-1', message: 'Insufficient balance' },
    });

    expect(prisma.payment.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { status: 'FAILED', failureReason: 'Insufficient balance' },
    });
    expect(prisma.payroll.update).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'payroll.disbursement.failed' }));
  });

  it('ignores event types it does not act on', async () => {
    const { service, prisma } = setup();
    prisma.payment.findFirst.mockResolvedValue({ id: 'p1', status: 'PENDING', payroll: { employee: {} } });

    await service.handleEvent({ event: 'transfer.pending', data: { reference: 'payroll-pr1-1' } });

    expect(prisma.payment.update).not.toHaveBeenCalled();
    expect(prisma.payroll.update).not.toHaveBeenCalled();
  });
});
