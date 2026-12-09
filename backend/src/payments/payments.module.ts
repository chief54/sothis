import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PaystackService } from './paystack.service';
import { BankAccountsController } from './bank-accounts.controller';
import { BankAccountsService } from './bank-accounts.service';
import { PaystackWebhookController } from './paystack-webhook.controller';
import { PaystackWebhookService } from './paystack-webhook.service';

@Module({
  imports: [AuthModule],
  controllers: [BankAccountsController, PaystackWebhookController],
  providers: [PaystackService, BankAccountsService, PaystackWebhookService],
  exports: [PaystackService],
})
export class PaymentsModule {}
