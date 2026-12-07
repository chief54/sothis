# Backup & disaster recovery

## What gets backed up

`BackupsService` (`src/backups/backups.service.ts`) exports one tenant's full
HR/payroll data as a single JSON file: users (no `passwordHash`, no MFA
secret/backup codes), employees (with contact, emergency contacts,
compensation history), departments, positions, leave types/balances/requests,
work schedules, shifts, attendance, overtime, salary structures, payroll
periods/runs/items/allowances/deductions, payslips, payments, employee
document metadata (filenames/types/sizes — not the binary file content,
which already lives in its own object storage), and the most recent 2,000
audit log rows.

## Where it's stored

- **Production**: Vercel Blob, under the key `<tenantId>/<backupId>.json`, as
  soon as `BLOB_READ_WRITE_TOKEN` is set.
- **Local dev** (no blob token configured): local disk, under
  `backend/uploads/backups/<tenantId>/<backupId>.json`.

Every backup is also tracked as a `tenant_backups` row (status, trigger,
size, per-table row counts, and any error), so a failed backup is visible
without needing to inspect storage directly. The 30 most recent successful
backups per tenant are kept; older ones have their stored content deleted
on the next successful run (`BackupsService.prune`).

## How it runs

- **Nightly, unattended**: Vercel's own Cron Jobs call
  `GET /api/platform/backups/run-scheduled` once a day (`vercel.json`'s
  `crons` block, `0 2 * * *` = 02:00 UTC). The route is public to the
  standard JWT guard but locked behind `CronGuard`, which requires
  `Authorization: Bearer <CRON_SECRET>` checked with a constant-time
  comparison (`common/guards/timing-safe-equal.ts`) — this must be set in
  the hosting environment for the schedule to actually fire; if it's unset,
  the route rejects every request with 401 rather than silently running
  unauthenticated.
- **On demand**: an Admin can trigger one immediately via
  `POST /api/backups` (gated by `organization.manage`, same permission as
  the rest of Organization Settings).
- **Listing / downloading**: `GET /api/backups` lists an organization's own
  recent backups; `GET /api/backups/:id/download` streams the JSON file.

## Restoring from a backup

There is no one-click "restore" button — a restore is a deliberate,
supervised operation, not something exposed over the API. To restore a
tenant's data from a backup file:

1. Download the backup JSON (via the API route above, or directly from
   Vercel Blob / the local `uploads/backups/` path for that tenant).
2. Confirm the target tenant row exists in `tenants` (restoring never
   recreates the tenant itself — only the records that hang off it).
3. For each top-level array in the file (in the order listed in "What gets
   backed up" above — parents before children, e.g. `departments` and
   `positions` before `employees`, `employees` before
   `employeeCompensations`), upsert the rows back via Prisma
   (`prisma.<model>.upsert` keyed on `id`), inside a transaction scoped to
   that tenant.
4. Re-run `prisma generate` / restart the app so any cached data clears,
   then spot-check row counts against the backup's own `tableCounts` field.

Because the export excludes `passwordHash` and MFA secrets, a restored
tenant's users come back **without working passwords or MFA** — issue
password-reset invitations (`POST /auth/account-invitations`) rather than
assuming existing credentials still work. This is intentional: a backup
file must never become a second place credentials can leak from.
