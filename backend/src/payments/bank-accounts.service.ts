import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PaystackService } from './paystack.service';
import { SetBankAccountDto } from './dto/set-bank-account.dto';

/** Masks all but the last 4 digits, e.g. "0123456789" -> "******6789". */
function maskAccountNumber(accountNumber: string): string {
  if (accountNumber.length <= 4) return accountNumber;
  return '*'.repeat(accountNumber.length - 4) + accountNumber.slice(-4);
}

@Injectable()
export class BankAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly paystack: PaystackService,
  ) {}

  listBanks() {
    return this.paystack.listBanks();
  }

  async get(tenantId: string, employeeId: string) {
    const account = await this.prisma.employeeBankAccount.findFirst({
      where: { tenantId, employeeId },
    });
    if (!account) return null;
    return { ...account, accountNumber: maskAccountNumber(account.accountNumber) };
  }

  /**
   * Resolves the account with Paystack first (catches a mistyped account
   * number before it's saved — the resolved name is what the UI shows the
   * caller to confirm) then upserts it. Any previously-cached
   * paystackRecipientCode is dropped: the account details changed, so the
   * old recipient no longer refers to the right destination and must be
   * recreated on the next disbursement.
   */
  async set(params: {
    tenantId: string;
    employeeId: string;
    dto: SetBankAccountDto;
    actorUserId: string;
  }) {
    const { tenantId, employeeId, dto, actorUserId } = params;

    const employee = await this.prisma.employee.findFirst({ where: { id: employeeId, tenantId } });
    if (!employee) throw new NotFoundException('Employee not found');

    const resolved = await this.paystack.resolveAccount(dto.accountNumber, dto.bankCode);

    const account = await this.prisma.employeeBankAccount.upsert({
      where: { employeeId },
      update: {
        bankCode: dto.bankCode,
        bankName: dto.bankName,
        accountNumber: resolved.accountNumber,
        accountName: resolved.accountName,
        paystackRecipientCode: null,
      },
      create: {
        tenantId,
        employeeId,
        bankCode: dto.bankCode,
        bankName: dto.bankName,
        accountNumber: resolved.accountNumber,
        accountName: resolved.accountName,
        createdById: actorUserId,
      },
    });

    await this.audit.record({
      tenantId,
      actorUserId,
      action: 'employee.bank_account.set',
      resourceType: 'EmployeeBankAccount',
      resourceId: account.id,
      metadata: { employeeId, bankName: dto.bankName, accountNameResolved: resolved.accountName },
    });

    return { ...account, accountNumber: maskAccountNumber(account.accountNumber) };
  }
}
