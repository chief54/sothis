import * as crypto from 'crypto';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const PAYSTACK_BASE_URL = 'https://api.paystack.co';

export interface ResolvedAccount {
  accountNumber: string;
  accountName: string;
}

export interface PaystackBank {
  name: string;
  code: string;
}

export interface TransferRecipientParams {
  name: string;
  accountNumber: string;
  bankCode: string;
}

export interface BulkTransferRequest {
  /** Amount in the tenant's major currency unit (e.g. cedis) — converted to minor units (pesewas) here. */
  amount: number;
  recipientCode: string;
  /** Our own unique reference (e.g. "payroll-<payrollId>") — echoed back on the webhook, used to match it to a Payment row. */
  reference: string;
  reason: string;
}

export interface BulkTransferResult {
  reference: string;
  transferCode: string | null;
  status: string;
}

interface PaystackEnvelope<T> {
  status: boolean;
  message: string;
  data: T;
}

/**
 * Thin wrapper around Paystack's Transfers API (spec: direct bulk salary
 * disbursement). Pure HTTP I/O, no business rules — PayrollService decides
 * what to disburse and to whom; this just talks to Paystack and translates
 * its responses/errors into something the rest of the app can use.
 *
 * Uses Node's built-in fetch rather than adding an HTTP client dependency —
 * this project runs Node 22.x (see backend/package.json's "engines"), which
 * ships fetch natively.
 */
@Injectable()
export class PaystackService {
  private readonly logger = new Logger(PaystackService.name);

  constructor(private readonly config: ConfigService) {}

  private get secretKey(): string {
    const key = this.config.get<string>('paystack.secretKey');
    if (!key) {
      throw new InternalServerErrorException(
        'Paystack is not configured for this environment (PAYSTACK_SECRET_KEY is unset).',
      );
    }
    return key;
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await fetch(`${PAYSTACK_BASE_URL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    let json: PaystackEnvelope<T> | undefined;
    try {
      json = (await response.json()) as PaystackEnvelope<T>;
    } catch {
      // fall through — json stays undefined, handled below
    }

    if (!response.ok || !json?.status) {
      const message = json?.message ?? `Paystack request failed (HTTP ${response.status})`;
      this.logger.warn(`Paystack ${method} ${path} failed: ${message}`);
      // 4xx from Paystack almost always means bad input we sent it (an
      // invalid account number, an unknown bank code) — surface that as a
      // client error rather than a 502, so the UI shows something actionable.
      if (response.status >= 400 && response.status < 500) {
        throw new BadRequestException(message);
      }
      throw new BadGatewayException(message);
    }

    return json.data;
  }

  /** Resolves an account number + bank code to the account holder's name, so a human can confirm it before it's saved. */
  async resolveAccount(accountNumber: string, bankCode: string): Promise<ResolvedAccount> {
    const data = await this.request<{ account_number: string; account_name: string }>(
      'GET',
      `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`,
    );
    return { accountNumber: data.account_number, accountName: data.account_name };
  }

  /** Banks Paystack supports for direct bank transfer in Ghana (GHS). */
  async listBanks(): Promise<PaystackBank[]> {
    const data = await this.request<Array<{ name: string; code: string }>>(
      'GET',
      '/bank?country=ghana&currency=GHS&type=ghipss',
    );
    return data.map((b) => ({ name: b.name, code: b.code }));
  }

  /** Creates (or Paystack dedupes) a transfer recipient and returns its recipient_code, needed for every future transfer to this account. */
  async createTransferRecipient(params: TransferRecipientParams): Promise<string> {
    const data = await this.request<{ recipient_code: string }>('POST', '/transferrecipient', {
      type: 'ghipss',
      name: params.name,
      account_number: params.accountNumber,
      bank_code: params.bankCode,
      currency: 'GHS',
    });
    return data.recipient_code;
  }

  /**
   * Submits a batch of transfers in one call (Paystack caps bulk transfer
   * batches at 100; PayrollService is responsible for chunking if a tenant
   * ever has more employees than that in one payroll period).
   *
   * A "success" status here means Paystack accepted and queued the
   * transfer, not that money has landed — final settlement arrives later
   * via the transfer.success/transfer.failed webhook (see
   * PaystackWebhookController), which is what actually marks a Payment
   * COMPLETED and the Payroll record PAID.
   */
  async initiateBulkTransfer(transfers: BulkTransferRequest[]): Promise<BulkTransferResult[]> {
    const data = await this.request<
      Array<{ reference: string; transfer_code?: string; status: string }>
    >('POST', '/transfer/bulk', {
      currency: 'GHS',
      source: 'balance',
      transfers: transfers.map((t) => ({
        amount: Math.round(t.amount * 100), // major unit -> pesewas
        recipient: t.recipientCode,
        reference: t.reference,
        reason: t.reason,
      })),
    });

    return data.map((d) => ({
      reference: d.reference,
      transferCode: d.transfer_code ?? null,
      status: d.status,
    }));
  }

  /** Constant-time verification of Paystack's `x-paystack-signature` header against the raw webhook body (HMAC-SHA512, same pattern as CronGuard's shared-secret check). */
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
    if (!signatureHeader) return false;
    const expected = crypto.createHmac('sha512', this.secretKey).update(rawBody).digest('hex');
    const expectedBuf = Buffer.from(expected);
    const providedBuf = Buffer.from(signatureHeader);
    if (expectedBuf.length !== providedBuf.length) {
      crypto.timingSafeEqual(expectedBuf, Buffer.alloc(expectedBuf.length));
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  }
}
