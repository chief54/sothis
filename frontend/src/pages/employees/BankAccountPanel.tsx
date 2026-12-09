import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Landmark, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { paymentsApi } from '@/lib/payments-api';
import { getApiErrorMessage } from '@/lib/api-client';

export function BankAccountPanel({ employeeId }: { employeeId: string }) {
  const [showEdit, setShowEdit] = useState(false);

  const { data: account, isLoading } = useQuery({
    queryKey: ['bank-account', employeeId],
    queryFn: () => paymentsApi.getBankAccount(employeeId),
  });

  return (
    <div className="flex flex-col gap-4 border-t border-slate-100 pt-6">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">Bank account for direct salary disbursement via Paystack.</p>
        <Button size="sm" variant="secondary" onClick={() => setShowEdit(true)}>
          {account ? <Pencil className="size-4" /> : <Landmark className="size-4" />}
          {account ? 'Edit bank account' : 'Add bank account'}
        </Button>
      </div>

      {isLoading && <p className="text-sm text-slate-400">Loading…</p>}
      {!isLoading && !account && (
        <p className="text-sm text-slate-400">No bank account on file — salary cannot be disbursed via Paystack until one is added.</p>
      )}
      {account && (
        <div className="rounded-lg border border-slate-200 px-4 py-3">
          <p className="text-sm font-medium text-slate-900">{account.accountName}</p>
          <p className="text-xs text-slate-500">
            {account.bankName} · {account.accountNumber}
          </p>
        </div>
      )}

      <BankAccountModal open={showEdit} onClose={() => setShowEdit(false)} employeeId={employeeId} />
    </div>
  );
}

const schema = z.object({
  bankCode: z.string().min(1, 'Select a bank'),
  accountNumber: z
    .string()
    .trim()
    .regex(/^\d{6,20}$/, 'Enter a valid account number'),
});

type FormValues = z.infer<typeof schema>;

function BankAccountModal({
  open,
  onClose,
  employeeId,
}: {
  open: boolean;
  onClose: () => void;
  employeeId: string;
}) {
  const queryClient = useQueryClient();

  const { data: banks } = useQuery({
    queryKey: ['payments', 'banks'],
    queryFn: paymentsApi.listBanks,
    enabled: open,
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
    setError,
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { bankCode: '', accountNumber: '' },
  });

  useEffect(() => {
    if (open) reset({ bankCode: '', accountNumber: '' });
  }, [open, reset]);

  const mutation = useMutation({
    mutationFn: (values: FormValues) => {
      const bank = banks?.find((b) => b.code === values.bankCode);
      return paymentsApi.setBankAccount(employeeId, {
        bankCode: values.bankCode,
        bankName: bank?.name ?? values.bankCode,
        accountNumber: values.accountNumber,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['bank-account', employeeId] });
      onClose();
    },
    onError: (error) => setError('root', { message: getApiErrorMessage(error) }),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Bank account"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button form="bank-account-form" type="submit" isLoading={isSubmitting}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="bank-account-form"
        className="flex flex-col gap-4"
        onSubmit={handleSubmit((values) => mutation.mutate(values))}
      >
        {errors.root && (
          <div className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-brand-error">{errors.root.message}</div>
        )}
        <Select label="Bank" {...register('bankCode')} error={errors.bankCode?.message}>
          <option value="">Select a bank</option>
          {banks?.map((b) => (
            <option key={b.code} value={b.code}>
              {b.name}
            </option>
          ))}
        </Select>
        <Input label="Account number" {...register('accountNumber')} error={errors.accountNumber?.message} />
        <p className="text-xs text-slate-500">
          The account holder's name will be resolved and shown automatically once saved — double-check it
          matches before paying this account.
        </p>
      </form>
    </Modal>
  );
}
