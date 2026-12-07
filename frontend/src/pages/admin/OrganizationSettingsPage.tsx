import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Users, Building2, UserCheck, MailPlus, ShieldCheck, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { KpiCard } from '@/components/ui/KpiCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Modal } from '@/components/ui/Modal';
import { organizationApi } from '@/lib/organization-api';
import { getApiErrorMessage } from '@/lib/api-client';
import { ROLE_LABELS } from '@/lib/nav-config';
import { useAuthStore } from '@/stores/auth-store';

const archiveSchema = z.object({
  password: z.string().min(1, 'Password is required'),
  reason: z.string().trim().max(500).optional(),
});

type ArchiveFormValues = z.infer<typeof archiveSchema>;

const schema = z.object({
  name: z.string().trim().min(1, 'Organization name is required').max(200),
  timezone: z.string().trim().min(1, 'Timezone is required').max(100),
  logoUrl: z.string().trim().url('Enter a valid URL').optional().or(z.literal('')),
});

type FormValues = z.infer<typeof schema>;

const securitySchema = z.object({
  passwordMinLength: z.number().int().min(10, 'Must be at least 10').max(64, 'Must be at most 64'),
  lockoutMaxAttempts: z.number().int().min(3, 'Must be at least 3').max(20, 'Must be at most 20'),
  lockoutDurationMinutes: z.number().int().min(1, 'Must be at least 1').max(1440, 'Must be at most 1440'),
  refreshTokenTtlDays: z.number().int().min(1, 'Must be at least 1').max(90, 'Must be at most 90'),
});

type SecurityFormValues = z.infer<typeof securitySchema>;

export function OrganizationSettingsPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const clearSession = useAuthStore((s) => s.clearSession);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const { data: org, isLoading } = useQuery({ queryKey: ['organization'], queryFn: organizationApi.get });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
    setError,
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', timezone: '', logoUrl: '' },
  });

  useEffect(() => {
    if (org) {
      reset({ name: org.name, timezone: org.timezone, logoUrl: org.logoUrl ?? '' });
    }
  }, [org, reset]);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      organizationApi.update({
        name: values.name,
        timezone: values.timezone,
        logoUrl: values.logoUrl || undefined,
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['organization'], updated);
      reset({ name: updated.name, timezone: updated.timezone, logoUrl: updated.logoUrl ?? '' });
    },
    onError: (error) => setError('root', { message: getApiErrorMessage(error) }),
  });

  const {
    register: registerSecurity,
    handleSubmit: handleSecuritySubmit,
    reset: resetSecurity,
    formState: { errors: securityErrors, isSubmitting: isSecuritySubmitting, isDirty: isSecurityDirty },
    setError: setSecurityError,
  } = useForm<SecurityFormValues>({
    resolver: zodResolver(securitySchema),
    defaultValues: { passwordMinLength: 10, lockoutMaxAttempts: 5, lockoutDurationMinutes: 15, refreshTokenTtlDays: 7 },
  });

  useEffect(() => {
    if (org) {
      resetSecurity(org.security);
    }
  }, [org, resetSecurity]);

  const securityMutation = useMutation({
    mutationFn: (values: SecurityFormValues) => organizationApi.update(values),
    onSuccess: (updated) => {
      queryClient.setQueryData(['organization'], updated);
      resetSecurity(updated.security);
    },
    onError: (error) => setSecurityError('root', { message: getApiErrorMessage(error) }),
  });

  const {
    register: registerArchive,
    handleSubmit: handleArchiveSubmit,
    reset: resetArchive,
    formState: { errors: archiveErrors, isSubmitting: isArchiveSubmitting },
    setError: setArchiveError,
  } = useForm<ArchiveFormValues>({
    resolver: zodResolver(archiveSchema),
    defaultValues: { password: '', reason: '' },
  });

  const archiveMutation = useMutation({
    mutationFn: (values: ArchiveFormValues) =>
      organizationApi.archive({ password: values.password, reason: values.reason || undefined }),
    onSuccess: () => {
      clearSession();
      navigate('/login', { replace: true });
    },
    onError: (error) => setArchiveError('root', { message: getApiErrorMessage(error) }),
  });

  const closeArchiveModal = () => {
    setShowArchiveModal(false);
    resetArchive({ password: '', reason: '' });
  };

  if (isLoading || !org) {
    return <p className="text-slate-400">Loading…</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Organization Settings</h1>
        <p className="mt-1 text-sm text-slate-500">
          Organization code <span className="font-mono font-medium text-slate-700">{org.code}</span> is used at
          login and cannot be changed here.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard icon={Users} label="Employees" value={org.stats.employeeCount} tone="info" />
        <KpiCard icon={UserCheck} label="Active users" value={org.stats.activeUserCount} tone="success" />
        <KpiCard icon={Building2} label="Departments" value={org.stats.departmentCount} tone="neutral" />
        <KpiCard
          icon={MailPlus}
          label="Pending invitations"
          value={org.stats.pendingInvitationCount}
          tone={org.stats.pendingInvitationCount > 0 ? 'warning' : 'neutral'}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
          <h2 className="text-base font-semibold text-slate-900">Profile</h2>
          <form
            className="mt-4 flex flex-col gap-4"
            onSubmit={handleSubmit((values) => mutation.mutate(values))}
          >
            {errors.root && (
              <div className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-brand-error">{errors.root.message}</div>
            )}
            <Input label="Organization name" {...register('name')} error={errors.name?.message} />
            <Input
              label="Timezone"
              {...register('timezone')}
              error={errors.timezone?.message}
              hint='IANA timezone, e.g. "Africa/Accra"'
            />
            <Input
              label="Logo URL (optional)"
              {...register('logoUrl')}
              error={errors.logoUrl?.message}
            />
            <div className="flex justify-end">
              <Button type="submit" isLoading={isSubmitting || mutation.isPending} disabled={!isDirty}>
                Save changes
              </Button>
            </div>
          </form>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Workforce by role</h2>
          <div className="mt-4 flex flex-col gap-2.5">
            {org.stats.roleBreakdown.map((r) => (
              <div key={r.code} className="flex items-center justify-between text-sm">
                <span className="text-slate-600">{ROLE_LABELS[r.code]}</span>
                <StatusBadge tone="neutral">{r.userCount}</StatusBadge>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4.5 text-brand-primary" />
          <h2 className="text-base font-semibold text-slate-900">Security policy</h2>
        </div>
        <p className="mt-1 text-sm text-slate-500">
          These limits are enforced by the backend for every account in this organization — changes take effect
          immediately for new logins, invitations, and token refreshes.
        </p>
        <form
          className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={handleSecuritySubmit((values) => securityMutation.mutate(values))}
        >
          {securityErrors.root && (
            <div className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-brand-error sm:col-span-2 lg:col-span-4">
              {securityErrors.root.message}
            </div>
          )}
          <Input
            type="number"
            label="Minimum password length"
            {...registerSecurity('passwordMinLength', { valueAsNumber: true })}
            error={securityErrors.passwordMinLength?.message}
          />
          <Input
            type="number"
            label="Failed-login lockout threshold"
            {...registerSecurity('lockoutMaxAttempts', { valueAsNumber: true })}
            error={securityErrors.lockoutMaxAttempts?.message}
            hint="Attempts before an account locks"
          />
          <Input
            type="number"
            label="Lockout duration (minutes)"
            {...registerSecurity('lockoutDurationMinutes', { valueAsNumber: true })}
            error={securityErrors.lockoutDurationMinutes?.message}
          />
          <Input
            type="number"
            label="Session lifetime (days)"
            {...registerSecurity('refreshTokenTtlDays', { valueAsNumber: true })}
            error={securityErrors.refreshTokenTtlDays?.message}
            hint="How long a signed-in session can be renewed"
          />
          <div className="flex items-end sm:col-span-2 lg:col-span-4 lg:justify-end">
            <Button
              type="submit"
              isLoading={isSecuritySubmitting || securityMutation.isPending}
              disabled={!isSecurityDirty}
            >
              Save security policy
            </Button>
          </div>
        </form>
      </div>

      <div className="rounded-xl border border-red-200 bg-red-50/50 p-6 shadow-sm">
        <div className="flex items-center gap-2">
          <AlertTriangle className="size-4.5 text-brand-error" />
          <h2 className="text-base font-semibold text-slate-900">Danger zone</h2>
        </div>
        <p className="mt-1 text-sm text-slate-500">
          Archiving this organization immediately deactivates it, signs out every user, and preserves all
          historical records (employees, payroll, leave, attendance, documents) in a read-only, auditable state.
          This is not permanent deletion and can only be reversed by a platform administrator.
        </p>
        <div className="mt-4 flex justify-end">
          <Button type="button" variant="danger" onClick={() => setShowArchiveModal(true)}>
            Archive organization
          </Button>
        </div>
      </div>

      <Modal
        open={showArchiveModal}
        onClose={closeArchiveModal}
        title="Archive organization"
        description="This will deactivate the organization and sign out everyone immediately. Historical data is kept, not deleted."
        size="sm"
        footer={
          <>
            <Button type="button" variant="secondary" onClick={closeArchiveModal}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="archive-organization-form"
              variant="danger"
              isLoading={isArchiveSubmitting || archiveMutation.isPending}
            >
              Confirm archive
            </Button>
          </>
        }
      >
        <form
          id="archive-organization-form"
          className="flex flex-col gap-4"
          onSubmit={handleArchiveSubmit((values) => archiveMutation.mutate(values))}
        >
          {archiveErrors.root && (
            <div className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-brand-error">
              {archiveErrors.root.message}
            </div>
          )}
          <Input
            type="password"
            label="Confirm your password"
            autoComplete="current-password"
            {...registerArchive('password')}
            error={archiveErrors.password?.message}
          />
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-slate-700">Reason (optional)</label>
            <textarea
              rows={3}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-primary focus:outline-none focus:ring-1 focus:ring-brand-primary"
              placeholder="e.g. Organization no longer active"
              {...registerArchive('reason')}
            />
            {archiveErrors.reason?.message && (
              <p className="text-sm text-brand-error">{archiveErrors.reason.message}</p>
            )}
          </div>
        </form>
      </Modal>
    </div>
  );
}
