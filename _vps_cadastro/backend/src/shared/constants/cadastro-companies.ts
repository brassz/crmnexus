import { COBRANCA_COMPANY_DEFS } from './cobranca-companies.js';

/**
 * Origens da ficha de cadastro.
 *
 * As seis primeiras são as financeiras da cobrança. Nexus PJ é o canal de
 * pessoa jurídica (workspace Nexus 2.0) — não entra na lista de cobrança.
 */
export const NEXUS_PJ_COMPANY_ID = 'nexus-pj';

export const CADASTRO_COMPANY_DEFS = [
  ...COBRANCA_COMPANY_DEFS.map((c) => ({
    id: c.id as string,
    label: c.label,
    brand: c.brand,
  })),
  {
    id: NEXUS_PJ_COMPANY_ID,
    label: 'NEXUS PJ',
    brand: 'Nexus Atendimento',
  },
] as const;

export type CadastroCompanyId = (typeof CADASTRO_COMPANY_DEFS)[number]['id'];

export const CADASTRO_COMPANY_IDS = CADASTRO_COMPANY_DEFS.map((c) => c.id);

export function getCadastroCompanyLabel(id: string): string {
  return CADASTRO_COMPANY_DEFS.find((c) => c.id === id)?.label || id;
}

export function isCadastroCompanyId(id: unknown): id is CadastroCompanyId {
  return typeof id === 'string' && CADASTRO_COMPANY_IDS.includes(id as CadastroCompanyId);
}

/** Cidades atendidas pelo canal PJ (mesmo recorte do fluxo de WhatsApp). */
export const NEXUS_PJ_ALLOWED_CITIES = [
  'Franca',
  'Ribeirão Corrente',
  'Restinga',
  'Cristais Paulista',
  'Claraval',
  'Patrocínio Paulista',
  'Ibiraci',
  'Batatais',
  'São José da Bela Vista',
] as const;

export const NEXUS_PJ_CITIES_LABEL =
  'Franca, Batatais, Cristais Paulista, Patrocínio Paulista, Restinga, Ribeirão Corrente, São José da Bela Vista, Claraval e Ibiraci';

const PJ_CITY_ALIASES: Record<string, string> = {
  franca: 'Franca',
  'ribeirao corrente': 'Ribeirão Corrente',
  ribeiraocorrente: 'Ribeirão Corrente',
  restinga: 'Restinga',
  'cristais paulista': 'Cristais Paulista',
  cristais: 'Cristais Paulista',
  claraval: 'Claraval',
  'patrocinio paulista': 'Patrocínio Paulista',
  patrocinio: 'Patrocínio Paulista',
  ibiraci: 'Ibiraci',
  batatais: 'Batatais',
  'sao jose da bela vista': 'São José da Bela Vista',
  'sao jose bela vista': 'São José da Bela Vista',
  'sj bela vista': 'São José da Bela Vista',
};

export function matchPjCity(raw: string): string | null {
  const key = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!key) return null;
  if (PJ_CITY_ALIASES[key]) return PJ_CITY_ALIASES[key];
  const exact = NEXUS_PJ_ALLOWED_CITIES.find(
    (c) =>
      c
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase() === key
  );
  return exact || null;
}

export const NEXUS_PJ_TEMPO_CNPJ = ['Menos de 6 meses', '6 meses ou mais'] as const;

export const NEXUS_PJ_FATURAMENTO = [
  { value: '0-10', label: 'R$ 0 a R$ 10 mil' },
  { value: '10-60', label: 'R$ 10 mil a R$ 60 mil' },
  { value: '60+', label: 'Acima de R$ 60 mil' },
] as const;

export const NEXUS_PJ_VALORES = [
  { value: '500', label: 'R$ 500' },
  { value: '1000', label: 'R$ 1.000' },
  { value: '2000', label: 'R$ 2.000 (com avalista)' },
] as const;
