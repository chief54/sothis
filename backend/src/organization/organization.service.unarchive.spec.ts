import { BadRequestException, NotFoundException } from '@nestjs/common';
import { OrganizationService } from './organization.service';

function setup() {
  const prisma: any = {
    tenant: { findUnique: jest.fn(), update: jest.fn() },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const service = new OrganizationService(prisma, audit as never);
  return { service, prisma, audit };
}

afterEach(() => jest.clearAllMocks());

describe('OrganizationService.unarchiveByCode', () => {
  it('throws if no tenant has that code', async () => {
    const { service, prisma } = setup();
    prisma.tenant.findUnique.mockResolvedValue(null);

    await expect(service.unarchiveByCode('NOPE')).rejects.toThrow(NotFoundException);
  });

  it('throws if the tenant is not currently archived', async () => {
    const { service, prisma } = setup();
    prisma.tenant.findUnique.mockResolvedValue({ id: 't1', code: 'ACME-CORP', isActive: true });

    await expect(service.unarchiveByCode('ACME-CORP')).rejects.toThrow(BadRequestException);
  });

  it('reactivates an archived tenant and clears the archive fields', async () => {
    const { service, prisma, audit } = setup();
    prisma.tenant.findUnique.mockResolvedValue({ id: 't1', code: 'ACME-CORP', isActive: false });
    prisma.tenant.update.mockResolvedValue({ id: 't1', code: 'ACME-CORP', name: 'Acme Corp', isActive: true });

    const result = await service.unarchiveByCode('acme-corp');

    expect(prisma.tenant.update).toHaveBeenCalledWith({
      where: { id: 't1' },
      data: { isActive: true, archivedAt: null, archivedByUserId: null, archiveReason: null },
    });
    expect(result).toEqual({ id: 't1', code: 'ACME-CORP', name: 'Acme Corp', isActive: true });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1', actorUserId: null, action: 'organization.unarchived' }),
    );
  });

  it('normalizes the code (trims, uppercases) before looking up the tenant', async () => {
    const { service, prisma } = setup();
    prisma.tenant.findUnique.mockResolvedValue({ id: 't1', code: 'ACME-CORP', isActive: false });
    prisma.tenant.update.mockResolvedValue({ id: 't1', code: 'ACME-CORP', name: 'Acme Corp', isActive: true });

    await service.unarchiveByCode('  acme-corp  ');

    expect(prisma.tenant.findUnique).toHaveBeenCalledWith({ where: { code: 'ACME-CORP' } });
  });
});
