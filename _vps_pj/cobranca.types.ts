export interface CobrancaPixKey {
  chave: string;
  tipo?: string;
  titular?: string;
  banco?: string;
}

export interface CobrancaAmounts {
  total: number;
  capital?: number;
  juros?: number;
  multa?: number;
}

export interface CobrancaPixInfo {
  banco?: string;
  titular?: string;
  chave: string;
  tipo?: string;
}

export interface CobrancaExportItem {
  message_text: string;
  amounts: CobrancaAmounts;
  pix?: CobrancaPixInfo;
  client_name: string;
  client_phone: string;
  client_cpf?: string | null;
  /** Id do cliente no Supabase da empresa (quando disponível) */
  client_id?: string;
  /** Endereço do cadastro (campo address / endereco) */
  address?: string | null;
  loan_id?: string;
  due_date: string;
  loan_date?: string | null;
  source: 'loan' | 'installment' | 'weekly';
  installment?: Record<string, unknown>;
  /** ISO do último pagamento do empréstimo (se houver) */
  last_payment_at?: string | null;
  company?: string;
  company_label?: string;
}

/** Filtros de busca de empréstimos / parcelas (opcionais — default = vence hoje). */
export interface CobrancaFetchFilter {
  /** Empréstimos abertos com due_date > hoje (ainda não vencidos) */
  active?: boolean;
  /** Empréstimos com due_date < hoje */
  overdue?: boolean;
  /** Empréstimos com due_date = hoje */
  due_today?: boolean;
  /**
   * Parcelamentos mensais (installment_payments) + semanais Unaí (loan_weekly_installments).
   * Quando true junto com active/overdue/due_today, aplica o mesmo recorte de datas nas parcelas.
   */
  installment?: boolean;
  /** Intervalo opcional (YYYY-MM-DD). Se ambos forem informados, prevalece sobre overdue/due_today/active. */
  date_from?: string;
  date_to?: string;
}

export interface CobrancaCompanyExport {
  company: string;
  company_label: string;
  pix_keys: CobrancaPixKey[];
  items: CobrancaExportItem[];
  fetched_at: string;
  error?: string;
}

export interface CobrancaExportSummary {
  companies: CobrancaCompanyExport[];
  total_items: number;
  total_pix_keys: number;
}

export interface CobrancaCompanyPixKeys {
  company: string;
  company_label: string;
  brand: string;
  pix_keys: CobrancaPixKey[];
  error?: string;
}
