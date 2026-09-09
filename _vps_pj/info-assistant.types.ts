import type { CobrancaCompanyId } from '../constants/cobranca-companies.js';

export type InfoAssistantIntent =
  | 'full_report'
  | 'loans'
  | 'payments'
  | 'address'
  | 'help'
  | 'unknown'
  | 'run_cobranca'
  | 'create_user'
  | 'assign_connection';

export interface InfoAssistantQuery {
  intent: InfoAssistantIntent;
  cpf?: string;
  name?: string;
  raw: string;
  companies?: string[];
  dueToday?: boolean;
  userName?: string;
  userEmail?: string;
  userPassword?: string;
  userRole?: string;
  userPhone?: string;
  instanceNames?: string[];
}

export interface InfoLoanSummary {
  loanId: string;
  status: string;
  dueDate: string;
  amount: number;
  originalAmount: number | null;
  interestRate: number;
  totalDue: number;
  capital: number;
  interest: number;
  fine: number;
  isOpen: boolean;
}

export interface InfoPaymentSummary {
  loanId: string;
  amount: number;
  paymentType: string | null;
  createdAt: string;
}

export interface InfoClientMatch {
  companyId: CobrancaCompanyId;
  companyLabel: string;
  brand: string;
  clientId: string;
  clientName: string;
  clientCpf: string | null;
  phone: string | null;
  address: string | null;
  loans: InfoLoanSummary[];
  payments: InfoPaymentSummary[];
}
