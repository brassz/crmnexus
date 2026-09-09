export const NOVIX_FIXED_PIX_HOLDER = 'RESOLVA SOLUCOES ASSESSORIA E CONSULTORIA LTDA';
export const DAILY_FINE_AMOUNT = 50;

export const COBRANCA_COMPANY_DEFS = [
  { id: 'empresa1', label: 'NOVIX CRED', brand: 'FRANCACRED / NOVIX', fixedPixHolder: NOVIX_FIXED_PIX_HOLDER },
  { id: 'empresa2', label: 'LITORAL CRED', brand: 'LITORALCRED' },
  { id: 'empresa3', label: 'MOGIANA CRED', brand: 'MOGIANA CRED' },
  { id: 'empresa4', label: 'IMPERATRIZ CRED', brand: 'CREDCAR' },
  { id: 'empresa5', label: 'UNAICRED', brand: 'UNAÍ CRED' },
  { id: 'empresa6', label: 'MOGIANA', brand: 'MOGIANA' },
] as const;

export type CobrancaCompanyId = (typeof COBRANCA_COMPANY_DEFS)[number]['id'];

export interface CobrancaCompanyConfig {
  id: CobrancaCompanyId;
  label: string;
  brand: string;
  fixedPixHolder?: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}
