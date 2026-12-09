import { apiClient } from './api-client';

export interface PaystackBank {
  name: string;
  code: string;
}

export interface EmployeeBankAccount {
  id: string;
  employeeId: string;
  bankCode: string;
  bankName: string;
  accountNumber: string; // masked, e.g. "******6789"
  accountName: string;
  paystackRecipientCode: string | null;
}

export interface SetBankAccountInput {
  bankCode: string;
  bankName: string;
  accountNumber: string;
}

export const paymentsApi = {
  listBanks: () => apiClient.get<PaystackBank[]>('/payments/banks').then((r) => r.data),

  getBankAccount: (employeeId: string) =>
    apiClient.get<EmployeeBankAccount | null>(`/payments/bank-accounts/${employeeId}`).then((r) => r.data),

  setBankAccount: (employeeId: string, payload: SetBankAccountInput) =>
    apiClient.put<EmployeeBankAccount>(`/payments/bank-accounts/${employeeId}`, payload).then((r) => r.data),
};
