import { NotFoundException } from '@nestjs/common';
import { BankAccountsService } from './bank-accounts.service';

function setup() {
  const prisma: any = {
    employee: { findFirst: jest.fn() },
    employeeBankAccount: { findFirst: jest.fn(), upsert: jest.fn() },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const paystack = {
    resolveAccount: jest.fn(),
    listBanks: jest.fn(),
  };
  const service = new BankAccountsService(prisma, audit as never, paystack as never);
  return { service, prisma, audit, paystack };
}

afterEach(() => jest.clearAllMocks());

describe('BankAccountsService.set', () => {
  it('rejects an employee that does not belong to this tenant', async () => {
    const { service, prisma } = setup();
    prisma.employee.findFirst.mockResolvedValue(null);

    await expect(
      service.set({
        tenantId: 't1',
        employeeId: 'e1',
        actorUserId: 'u1',
        dto: { bankCode: '058', bankName: 'GTBank', accountNumber: '0123456789' },
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('resolves the account via Paystack before saving, and masks the number in the response', async () => {
    const { service, prisma, paystack, audit } = setup();
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1' });
    paystack.resolveAccount.mockResolvedValue({ accountNumber: '0123456789', accountName: 'Ama Darko' });
    prisma.employeeBankAccount.upsert.mockResolvedValue({
      id: 'ba1',
      employeeId: 'e1',
      bankCode: '058',
      bankName: 'GTBank',
      accountNumber: '0123456789',
      accountName: 'Ama Darko',
      paystackRecipientCode: null,
    });

    const result = await service.set({
      tenantId: 't1',
      employeeId: 'e1',
      actorUserId: 'u1',
      dto: { bankCode: '058', bankName: 'GTBank', accountNumber: '0123456789' },
    });

    expect(paystack.resolveAccount).toHaveBeenCalledWith('0123456789', '058');
    expect(prisma.employeeBankAccount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ accountName: 'Ama Darko', paystackRecipientCode: null }),
      }),
    );
    expect(result.accountNumber).toBe('******6789');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'employee.bank_account.set' }));
  });

  it('propagates a Paystack resolve failure without saving anything', async () => {
    const { service, prisma, paystack } = setup();
    prisma.employee.findFirst.mockResolvedValue({ id: 'e1' });
    paystack.resolveAccount.mockRejectedValue(new Error('Could not resolve account name'));

    await expect(
      service.set({
        tenantId: 't1',
        employeeId: 'e1',
        actorUserId: 'u1',
        dto: { bankCode: '058', bankName: 'GTBank', accountNumber: 'bad' },
      }),
    ).rejects.toThrow('Could not resolve account name');
    expect(prisma.employeeBankAccount.upsert).not.toHaveBeenCalled();
  });
});

describe('BankAccountsService.get', () => {
  it('returns null when no bank account is on file', async () => {
    const { service, prisma } = setup();
    prisma.employeeBankAccount.findFirst.mockResolvedValue(null);

    expect(await service.get('t1', 'e1')).toBeNull();
  });

  it('masks the account number of an existing bank account', async () => {
    const { service, prisma } = setup();
    prisma.employeeBankAccount.findFirst.mockResolvedValue({ accountNumber: '0123456789' });

    const result = await service.get('t1', 'e1');
    expect(result!.accountNumber).toBe('******6789');
  });
});
