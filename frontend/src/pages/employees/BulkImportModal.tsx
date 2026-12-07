import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { employeesApi, type BulkImportResult } from '@/lib/employees-api';
import { getApiErrorMessage } from '@/lib/api-client';

const CSV_TEMPLATE =
  'firstName,lastName,email,phone,dateOfBirth,gender,departmentName,positionTitle,employmentType,startDate\n' +
  'Jane,Doe,jane.doe@example.com,+233200000000,1990-05-12,FEMALE,Engineering,Software Engineer,FULL_TIME,2024-01-15\n';

function downloadTemplate() {
  const blob = new Blob([CSV_TEMPLATE], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'employee-import-template.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function BulkImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<BulkImportResult | null>(null);

  const mutation = useMutation({
    mutationFn: (file: File) => employeesApi.bulkImport(file),
    onSuccess: (data) => {
      setResult(data);
      setErrorMessage(null);
      if (data.imported > 0) {
        queryClient.invalidateQueries({ queryKey: ['employees'] });
      }
    },
    onError: (error) => setErrorMessage(getApiErrorMessage(error)),
  });

  function handleClose() {
    setResult(null);
    setErrorMessage(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    onClose();
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setResult(null);
    setErrorMessage(null);
    mutation.mutate(file);
  }

  return (
    <Modal open={open} onClose={handleClose} title="Import employees from CSV" size="md">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-slate-500">
          Upload a CSV to create many employee records at once. Department and position are matched by name — set
          those up first, or leave the columns blank. Rows with problems are skipped and listed below; everything
          else still imports.
        </p>

        <button
          type="button"
          onClick={downloadTemplate}
          className="self-start text-sm font-medium text-brand-primary hover:underline"
        >
          Download CSV template
        </button>

        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 px-6 py-8 text-center hover:border-brand-primary">
          <Upload className="size-6 text-slate-400" />
          <span className="text-sm font-medium text-slate-700">
            {mutation.isPending ? 'Uploading…' : 'Choose a CSV file'}
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            disabled={mutation.isPending}
            onChange={handleFileChange}
          />
        </label>

        {errorMessage && (
          <div className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-brand-error">{errorMessage}</div>
        )}

        {result && (
          <div className="flex flex-col gap-3">
            <div className="flex gap-4 rounded-lg bg-slate-50 px-3.5 py-2.5 text-sm">
              <span className="font-medium text-emerald-700">{result.imported} imported</span>
              {result.failed > 0 && (
                <span className="font-medium text-brand-error">{result.failed} failed</span>
              )}
            </div>
            {result.failed > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.results
                      .filter((r) => !r.success)
                      .map((r) => (
                        <tr key={r.row}>
                          <td className="px-3 py-2 text-slate-500">{r.row}</td>
                          <td className="px-3 py-2 text-brand-error">{r.error}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end">
          <Button variant="secondary" onClick={handleClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}
