import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

interface PaystackWebhookEvent {
  event: string;
  data: {
    reference?: string;
    reason?: string;
    message?: string;
  };
}

/**
 * Handles the asynchronous side of a Paystack disbursement: the bulk
 * transfer call only means Paystack *accepted* the request, not that money
 * has actually settled. Final status always arrives here, later, via
 * webhook — this is what actually flips a Payment to COMPLETED/FAILED and a
 * Payroll record to PAID.
 */
@Injectable()
export class PaystackWebhookService {
  private readonly logger = new Logger(PaystackWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async handleEvent(event: PaystackWebhookEvent): Promise<void> {
    const reference = event.data?.reference;
    if (!reference) return;

    const payment = await this.prisma.payment.findFirst({
      where: { reference },
      include: { payroll: { include: { employee: true } } },
    });
    if (!payment) {
      this.logger.warn(`Paystack webhook ${event.event} for unknown reference ${reference}`);
      return;
    }

    if (event.event === 'transfer.success') {
      if (payment.status === 'COMPLETED') return; // already processed — webhooks can be delivered more than once
      await this.prisma.$transaction(async (tx) => {
        await tx.payment.update({ where: { id: payment.id }, data: { status: 'COMPLETED', paidAt: new Date() } });
        await tx.payroll.update({ where: { id: payment.payrollId }, data: { status: 'PAID', paidAt: new Date() } });
      });
      await this.audit.record({
        tenantId: payment.tenantId,
        action: 'payroll.disbursement.succeeded',
        resourceType: 'Payment',
        resourceId: payment.id,
        metadata: { reference, payrollId: payment.payrollId },
      });
      if (payment.payroll.employee.userId) {
        await this.notifications.create({
          tenantId: payment.tenantId,
          userId: payment.payroll.employee.userId,
          category: 'PAYROLL',
          title: 'Salary paid',
          message: 'Your salary has been deposited into your bank account.',
          link: '/payslips',
        });
      }
    } else if (event.event === 'transfer.failed' || event.event === 'transfer.reversed') {
      if (payment.status === 'FAILED') return;
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'FAILED', failureReason: event.data?.message ?? event.event },
      });
      await this.audit.record({
        tenantId: payment.tenantId,
        action: 'payroll.disbursement.failed',
        resourceType: 'Payment',
        resourceId: payment.id,
        metadata: { reference, payrollId: payment.payrollId, reason: event.data?.message ?? event.event },
      });
    }
    // Other event types (transfer.pending, etc.) carry no new information we
    // act on — a bulk transfer's own response already recorded PENDING.
  }
}
