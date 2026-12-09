import { Controller, Headers, Post, RawBodyRequest, Req, UnauthorizedException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Request } from 'express';
import { PaystackService } from './paystack.service';
import { PaystackWebhookService } from './paystack-webhook.service';
import { Public } from '../common/decorators/public.decorator';

/**
 * Receives Paystack's transfer.success/transfer.failed/transfer.reversed
 * events. No tenant user is involved and there's no shared secret Paystack
 * lets us configure in advance for this — instead every request must carry
 * a valid `x-paystack-signature` HMAC of the raw body, computed with our
 * own secret key (see PaystackService.verifyWebhookSignature). Excluded
 * from Swagger — this isn't a route any human or frontend ever calls.
 */
@ApiExcludeController()
@Controller('webhooks/paystack')
@Public()
export class PaystackWebhookController {
  constructor(
    private readonly paystack: PaystackService,
    private readonly webhookService: PaystackWebhookService,
  ) {}

  @Post()
  async handle(@Req() req: RawBodyRequest<Request>, @Headers('x-paystack-signature') signature?: string) {
    if (!req.rawBody || !this.paystack.verifyWebhookSignature(req.rawBody, signature)) {
      throw new UnauthorizedException('Invalid Paystack webhook signature');
    }

    const event = JSON.parse(req.rawBody.toString('utf8'));
    await this.webhookService.handleEvent(event);
    return { received: true };
  }
}
