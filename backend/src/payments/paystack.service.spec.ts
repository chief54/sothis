import * as crypto from 'crypto';
import { BadGatewayException, BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { PaystackService } from './paystack.service';

function setup(secretKey: string | undefined = 'sk_test_secret') {
  const config = { get: jest.fn(() => secretKey) };
  const service = new PaystackService(config as never);
  return { service, config };
}

function mockFetchOnce(status: number, body: unknown) {
  (global.fetch as jest.Mock).mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  });
}

beforeEach(() => {
  global.fetch = jest.fn();
});

afterEach(() => jest.clearAllMocks());

describe('PaystackService', () => {
  it('throws if PAYSTACK_SECRET_KEY is unset, rather than calling out with an empty key', async () => {
    const { service } = setup('');
    await expect(service.resolveAccount('0123456789', '058')).rejects.toThrow(
      InternalServerErrorException,
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  describe('resolveAccount', () => {
    it('returns the resolved account name on success', async () => {
      const { service } = setup();
      mockFetchOnce(200, {
        status: true,
        message: 'ok',
        data: { account_number: '0123456789', account_name: 'Ama Darko' },
      });

      const result = await service.resolveAccount('0123456789', '058');

      expect(result).toEqual({ accountNumber: '0123456789', accountName: 'Ama Darko' });
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/bank/resolve?account_number=0123456789&bank_code=058'),
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('raises a client error (not a gateway error) when Paystack rejects an invalid account', async () => {
      const { service } = setup();
      mockFetchOnce(422, { status: false, message: 'Could not resolve account name' });

      await expect(service.resolveAccount('bad-account', '058')).rejects.toThrow(BadRequestException);
    });

    it('raises a gateway error for an upstream 5xx', async () => {
      const { service } = setup();
      mockFetchOnce(502, { status: false, message: 'Bad gateway' });

      await expect(service.resolveAccount('0123456789', '058')).rejects.toThrow(BadGatewayException);
    });
  });

  describe('createTransferRecipient', () => {
    it('returns the recipient_code', async () => {
      const { service } = setup();
      mockFetchOnce(200, { status: true, message: 'ok', data: { recipient_code: 'RCP_123' } });

      const code = await service.createTransferRecipient({
        name: 'Ama Darko',
        accountNumber: '0123456789',
        bankCode: '058',
      });

      expect(code).toBe('RCP_123');
      const [, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(JSON.parse(init.body)).toMatchObject({
        type: 'ghipss',
        account_number: '0123456789',
        bank_code: '058',
        currency: 'GHS',
      });
    });
  });

  describe('initiateBulkTransfer', () => {
    it('converts major-unit amounts to pesewas and maps results back by reference', async () => {
      const { service } = setup();
      mockFetchOnce(200, {
        status: true,
        message: 'ok',
        data: [{ reference: 'ref-1', transfer_code: 'TRF_1', status: 'success' }],
      });

      const results = await service.initiateBulkTransfer([
        { amount: 1500.5, recipientCode: 'RCP_123', reference: 'ref-1', reason: 'Salary' },
      ]);

      expect(results).toEqual([{ reference: 'ref-1', transferCode: 'TRF_1', status: 'success' }]);
      const [, init] = (global.fetch as jest.Mock).mock.calls[0];
      const payload = JSON.parse(init.body);
      expect(payload.transfers[0].amount).toBe(150050);
    });
  });

  describe('verifyWebhookSignature', () => {
    it('accepts a signature computed with the correct secret', () => {
      const { service } = setup('sk_test_secret');
      const rawBody = Buffer.from(JSON.stringify({ event: 'transfer.success' }));
      const signature = crypto.createHmac('sha512', 'sk_test_secret').update(rawBody).digest('hex');

      expect(service.verifyWebhookSignature(rawBody, signature)).toBe(true);
    });

    it('rejects a signature computed with the wrong secret', () => {
      const { service } = setup('sk_test_secret');
      const rawBody = Buffer.from(JSON.stringify({ event: 'transfer.success' }));
      const wrongSignature = crypto.createHmac('sha512', 'not-the-secret').update(rawBody).digest('hex');

      expect(service.verifyWebhookSignature(rawBody, wrongSignature)).toBe(false);
    });

    it('rejects a missing signature header', () => {
      const { service } = setup('sk_test_secret');
      const rawBody = Buffer.from(JSON.stringify({ event: 'transfer.success' }));

      expect(service.verifyWebhookSignature(rawBody, undefined)).toBe(false);
    });

    it('rejects a signature of the wrong length without throwing', () => {
      const { service } = setup('sk_test_secret');
      const rawBody = Buffer.from('{}');

      expect(service.verifyWebhookSignature(rawBody, 'too-short')).toBe(false);
    });
  });
});
