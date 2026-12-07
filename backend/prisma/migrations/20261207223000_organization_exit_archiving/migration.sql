-- Organization exit data archiving: a tenant that offboards is marked
-- archived, not purged. Data stays intact and auditable after exit.
ALTER TABLE "tenants" ADD COLUMN "archivedAt" TIMESTAMP(3);
ALTER TABLE "tenants" ADD COLUMN "archivedByUserId" TEXT;
ALTER TABLE "tenants" ADD COLUMN "archiveReason" TEXT;
