import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { payrollApi } from '@/lib/payroll-api';
import { getApiErrorMessage } from '@/lib/api-client';

interface DisburseResult {
  requested: number;
  queued: number;
  failedToQueue: number;
  skippedNoBankAccount: string[];
}

/**
 * Submits the bulk Paystack transfer and shows the outcome. "Queued" means
 * Paystack accepted the transfer, not that it has settled — final status
 * (paid / failed) arrives later via webhook, so this modal's job is just to
 * confirm the batch was submitted and flag anyone it had to skip.
 */
export function DisburseModal({
  open,
  onClose,
  periodId,
  approvedCount,
}: {
  open: boolean;
  onClose: () => void;
  periodId: string;
  approvedCount: number;
}) {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<DisburseResult | null>(null);

  const mutation = useMutation({
    mutationFn: () => payrollApi.disbursePeriod(periodId),
    onSuccess: (data) => {
      setResult(data);
      queryClient.invalidateQueries({ queryKey: ['payroll', 'period', periodId] });
    },
  });

  function handleClose() {
    setResult(null);
    mutation.reset();
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Disburse salaries via Paystack"
      size="sm"
      footer={
        result ? (
          <Button onClick={handleClose}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={handleClose} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button isLoading={mutation.isPending} onClick={() => mutation.mutate()}>
              Confirm &amp; disburse
            </Button>
          </>
        )
      }
    >
      {!result ? (
        <div className="flex flex-col gap-3 text-sm text-slate-600">
          <p>
            This will submit a bulk bank transfer for all <strong>{approvedCount}</strong> approved payroll
            record{approvedCount === 1 ? '' : 's'} in this period that have a bank account on file.
          </p>
          <p>
            Employees without a bank account on file will be skipped and listed afterward — this will not
            block the rest of the batch.
          </p>
          <p className="text-slate-500">
            This submits real transfer requests to Paystack. Each payment stays "Pending" until Paystack
            confirms settlement.
          </p>
          {mutation.error && (
            <div className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-brand-error">
              {getApiErrorMessage(mutation.error)}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-slate-700">
            Submitted {result.queued} of {result.requested} payment{result.requested === 1 ? '' : 's'} to
            Paystack.
          </p>
          {result.failedToQueue > 0 && (
            <div className="rounded-lg bg-red-50 px-3.5 py-2.5 text-brand-error">
              {result.failedToQueue} transfer{result.failedToQueue === 1 ? '' : 's'} were rejected by
              Paystack at submission and marked Failed — check each employee's bank details.
            </div>
          )}
          {result.skippedNoBankAccount.length > 0 && (
            <div className="rounded-lg bg-amber-50 px-3.5 py-2.5 text-amber-700">
              <p className="font-medium">No bank account on file — skipped:</p>
              <ul className="mt-1 list-inside list-disc">
                {result.skippedNoBankAccount.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
