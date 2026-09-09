/**
 * Apuração determinística de extratos, holerites e vínculo empregatício.
 *
 * Todos os números do relatório (entradas, saídas, comprometimento, classificação)
 * saem daqui. O modelo de linguagem só redige texto em cima destes valores —
 * somar/classificar via LLM produz divergência de centavos e indicador errado.
 */

export type TxKind = 'entrada' | 'saida';

export type TxCategory =
  | 'salario'
  | 'beneficio'
  | 'pix_recebido'
  | 'pix_enviado'
  | 'transferencia_propria'
  | 'deposito_dinheiro'
  | 'estorno'
  | 'apostas'
  | 'instituicao_financeira'
  | 'emprestimo'
  | 'discricionario'
  | 'cheque_especial'
  | 'tarifa'
  | 'boleto'
  | 'saque'
  | 'compra'
  | 'outros';

export interface StatementTx {
  date: string | null;
  description: string;
  counterparty: string | null;
  amount: number;
  kind: TxKind;
  category: TxCategory;
  balance_after: number | null;
}

export interface IndicatorFlag {
  found: boolean;
  total: number;
  count: number;
  details: string[];
  note?: string;
}

export type Predictability = 'ALTA' | 'MEDIA' | 'BAIXA';
export type FinancialGrade = 'A' | 'B' | 'C' | 'D' | 'E';

export interface PayslipLoan {
  label: string;
  amount: number;
}

export interface PayslipInfo {
  employer: string | null;
  gross: number | null;
  net: number | null;
  base_salary: number | null;
  loans: PayslipLoan[];
  has_loan: boolean;
  reference: string | null;
}

export interface EmploymentInfo {
  employer: string | null;
  since: string | null;
  salary: number | null;
  active: boolean | null;
}

export interface FinancialReport {
  has_statement: boolean;
  client_name: string | null;
  cpf: string | null;
  bank: string | null;
  agency: string | null;
  account: string | null;
  period_start: string | null;
  period_end: string | null;
  period_months: number;
  analyzed_at: string;

  total_inflows: number;
  effective_income: number;
  total_outflows: number;
  result: number;
  avg_monthly_inflows: number;
  avg_monthly_outflows: number;
  commitment_pct: number;

  gambling: IndicatorFlag;
  financial_institutions: IndicatorFlag;
  loans: IndicatorFlag;
  negative_balance: IndicatorFlag;
  overdraft: IndicatorFlag;
  discretionary: IndicatorFlag;
  salary_credit: IndicatorFlag;

  predictability: Predictability;
  predictability_reason: string;
  grade: FinancialGrade;
  grade_reason: string;
  grade_score: number;

  closing_balances_shown: number;
  closing_balances_below_threshold: number;
  low_balance_threshold: number;

  top_inflows: Array<{ name: string; total: number; share_pct: number }>;
  income_exclusions: Array<{ label: string; amount: number }>;
  income_criteria: string;

  reconciliation: {
    opening_balance: number | null;
    closing_balance: number | null;
    computed_closing: number | null;
    difference: number | null;
    ok: boolean;
  };

  transactions: StatementTx[];
  transactions_count: number;
  payslip: PayslipInfo | null;
  employment: EmploymentInfo | null;

  parse_quality: 'alta' | 'media' | 'baixa';
  warnings: string[];
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

const MONEY_TOKEN = /-?(?:R\$\s*)?\d{1,3}(?:\.\d{3})+,\d{2}|-?(?:R\$\s*)?\d+,\d{2}/g;

export function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function parseMoney(raw: string): number {
  const negative = /^\s*-/.test(raw) || /\(\s*[\d.,]+\s*\)/.test(raw);
  const digits = raw.replace(/[^\d,]/g, '').replace(/\./g, '').replace(',', '.');
  const parsed = Number(digits);
  if (!Number.isFinite(parsed)) return 0;
  return negative ? -parsed : parsed;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatBRL(value: number): string {
  const abs = Math.abs(value)
    .toFixed(2)
    .replace('.', ',')
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${value < 0 ? '-' : ''}R$ ${abs}`;
}

const CONNECTIVES = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'no', 'na']);

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word, index) =>
      index > 0 && CONNECTIVES.has(word) ? word : word[0].toUpperCase() + word.slice(1)
    )
    .join(' ');
}

function toIsoDate(day: string, month: string, year: string): string {
  const fullYear = year.length === 2 ? `20${year}` : year;
  return `${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function formatBrDate(iso: string | null): string | null {
  if (!iso) return null;
  const [year, month, day] = iso.split('-');
  if (!year || !month || !day) return null;
  return `${day}/${month}/${year}`;
}

/* ------------------------------------------------------------------ */
/* Dicionários de classificação                                        */
/* ------------------------------------------------------------------ */

const GAMBLING = [
  'bet365', 'betano', 'betfair', 'betnacional', 'betsson', 'betboo', 'betmgm', 'betpix',
  'pixbet', '1xbet', 'sportingbet', 'superbet', 'estrelabet', 'vaidebet', 'br4bet',
  'apostaganha', 'aposta ganha', 'bateubet', 'blaze', 'stake', 'rivalo', 'parimatch',
  'esportes da sorte', 'esportesdasorte', 'f12bet', 'jonbet', 'luvabet', 'pagbet',
  'h2bet', 'mcgames', 'pin-up', 'bcgame', 'reals bet', 'segurobet', 'lottoland',
  'fortune tiger', 'tigrinho', 'cassino', 'casino', 'bingo', 'jogo do bicho',
  'aposta', 'apostas', 'betting', 'gaming', 'bilhete premiado',
];

const GAMBLING_WORD = /\bbet\b/;

const LENDERS = [
  'crefisa', 'agibank', 'banco bmg', 'bmg', 'banco pan', 'banco safra', 'ole consignado',
  'facta', 'daycoval', 'parana banco', 'mercantil', 'losango', 'crediare', 'crefaz',
  'simplic', 'creditas', 'noverde', 'lendico', 'geru', 'financeira', 'promotora',
  'fomento mercantil', 'factoring', 'sicoob', 'sicredi', 'cooperativa de credito',
];

const LOANS = [
  'emprestimo', 'consignado', 'financiamento', 'refinanciamento', 'refin',
  'portabilidade', 'credito pessoal', 'crediario', 'cdc', 'prestacao',
  'parcelamento', 'carne', 'leasing',
];

const DISCRETIONARY = [
  'ifood', 'rappi', 'uber eats', '99food', 'lanchonete', 'pastelaria', 'pastel',
  'hamburgueria', 'burger', 'pizzaria', 'pizza', 'restaurante', 'churrascaria',
  'choperia', 'cervejaria', 'distribuidora de bebidas', 'tabacaria', 'acai',
  'sorveteria', 'doceria', 'confeitaria', 'padaria', 'cafeteria', 'starbucks',
  'mcdonalds', 'mc donald', 'burger king', 'subway', 'bobs', 'kfc', 'spoleto', 'outback',
  'netflix', 'spotify', 'disney', 'hbo', 'prime video', 'deezer', 'youtube premium',
  'crunchyroll', 'steam', 'playstation', 'xbox', 'google play', 'app store',
  'cinema', 'cinemark', 'uber', '99app', '99 tecnologia', 'cabify', 'indriver',
  'shein', 'shopee', 'aliexpress', 'perfumaria', 'boticario', 'natura', 'avon',
  'salao', 'barbearia', 'tatuagem', 'free fire', 'roblox',
];

const DISCRETIONARY_WORD = /\bbar\b|\blanches\b|\bsnack\b/;

const OWN_TRANSFER = [
  'transferencia entre contas', 'entre contas', 'mesma titularidade', 'mesmo titular',
  'transf propria', 'transferencia propria', 'aplicacao', 'resgate', 'poupanca',
  'conta investimento', 'aplic autom', 'resgate autom',
];

const CASH_DEPOSIT = [
  'deposito em dinheiro', 'deposito dinheiro', 'deposito atm', 'deposito online',
  'terminal de autoatendimento', 'envelope', 'deposito em envelope', 'dep dinheiro',
];

const REVERSAL = [
  'estorno', 'devolucao', 'reembolso', 'cancelamento', 'ajuste a credito',
  'credito de estorno', 'reversao',
];

const SALARY = [
  'salario', 'remuneracao', 'folha de pagamento', 'fopag', 'pgto salario',
  'pagamento salario', 'credito salario', 'provento', 'holerite', 'pro labore',
  'adiantamento salarial', '13 salario', 'decimo terceiro', 'ferias', 'rescisao',
  'vale salario',
];

const BENEFIT = [
  'inss', 'beneficio', 'bolsa familia', 'auxilio', 'seguro desemprego', 'bpc',
  'pis/pasep', 'fgts', 'aposentadoria', 'pensao', 'salario maternidade',
];

const OVERDRAFT = [
  'cheque especial', 'adiantamento a depositante', 'adiantamento depositante',
  'limite de credito utilizado', 'saldo devedor', 'juros cheque especial',
  'juros do cheque especial', 'lis ', 'conta garantida',
];

const FEES = [
  'tarifa', 'taxa de', 'manutencao de conta', 'cesta de servicos', 'iof',
  'anuidade', 'juros', 'multa', 'encargos', 'ir sobre', 'iss',
];

const BANKISH = /\bbanco\b|\bs\.?\/?a\.?\b|\bbcp\b|\bcaixa economica\b|\bbradesco\b|\bitau\b|\bsantander\b|\bnubank\b|\binter\b|\bc6\b|\bwill bank\b|\bpicpay\b|\bmercado pago\b|\bpagseguro\b/;

/**
 * Pagamento cujo favorecido é claramente uma instituição financeira — vira
 * indicador "SIM, natureza a validar" (o extrato não diz se é empréstimo,
 * financiamento ou cartão).
 */
const FINANCIAL_PAYEE = /\bbanco\b|\bfinanceira\b|\bcr[eé]dito\b|\bcart[aã]o\b|\bfatura\b|consignad|\bcredicard\b|\bcsf\b/;

function matchesAny(haystack: string, needles: string[]): string | null {
  for (const needle of needles) {
    if (haystack.includes(needle)) return needle;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Classificação de lançamento                                         */
/* ------------------------------------------------------------------ */

function categorize(description: string, kind: TxKind, holderName: string | null): TxCategory {
  const key = normalize(description);

  if (matchesAny(key, GAMBLING) || GAMBLING_WORD.test(key)) return 'apostas';
  if (matchesAny(key, REVERSAL)) return 'estorno';
  if (matchesAny(key, OVERDRAFT)) return 'cheque_especial';
  if (matchesAny(key, LOANS)) return 'emprestimo';

  if (kind === 'entrada') {
    if (matchesAny(key, SALARY)) return 'salario';
    if (matchesAny(key, BENEFIT)) return 'beneficio';
    if (matchesAny(key, CASH_DEPOSIT)) return 'deposito_dinheiro';
    if (isOwnTransfer(key, holderName)) return 'transferencia_propria';
    if (key.includes('pix')) return 'pix_recebido';
    return 'outros';
  }

  if (isOwnTransfer(key, holderName)) return 'transferencia_propria';
  if (matchesAny(key, DISCRETIONARY) || DISCRETIONARY_WORD.test(key)) return 'discricionario';
  if (matchesAny(key, LENDERS) || FINANCIAL_PAYEE.test(key)) return 'instituicao_financeira';
  if (matchesAny(key, FEES)) return 'tarifa';
  if (key.includes('saque')) return 'saque';
  if (
    key.includes('boleto') ||
    key.includes('titulo') ||
    key.includes('fatura') ||
    /pagto eletron|pagamento eletron|cobranca|tributo|darf|\bgps\b|\bdas\b/.test(key)
  ) {
    return BANKISH.test(key) ? 'instituicao_financeira' : 'boleto';
  }
  if (key.includes('pix')) return 'pix_enviado';
  if (key.includes('compra') || key.includes('cartao') || key.includes('debito')) return 'compra';
  return 'outros';
}

function isOwnTransfer(key: string, holderName: string | null): boolean {
  if (matchesAny(key, OWN_TRANSFER)) return true;
  if (!holderName) return false;
  const parts = normalize(holderName).split(/\s+/).filter((p) => p.length >= 4);
  if (parts.length < 2) return false;
  const hits = parts.filter((part) => key.includes(part)).length;
  return hits >= Math.min(2, parts.length);
}

/** "ITT AUTOMACAO E CERTI 14/07" -> "Itt Automacao e Certi" */
function cleanPartyName(party: string): string | null {
  const cleaned = party
    .replace(/\d{2}\/\d{2}(?:\/\d{2,4})?\s*$/, '')
    .replace(/^\d{2}\.\d{3}\.\d{3}\s*/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.length >= 2 ? titleCase(cleaned) : null;
}

/** Remove prefixos de tipo de lançamento para sobrar o nome da contraparte. */
function extractCounterparty(description: string): string | null {
  let text = description
    .replace(MONEY_TOKEN, ' ')
    .replace(/\d{2}\/\d{2}(?:\/\d{2,4})?/g, ' ')
    .replace(
      /\b(pix|ted|doc|tev|transferencia|transferência|recebido|enviado|recebida|enviada|credito|crédito|debito|débito|pagamento|pagto|pgto|de|para|em|conta|cpf|cnpj|agencia|agência|n[uú]mero|documento|dinheiro|qr\s*code|chave|via)\b/gi,
      ' '
    )
    .replace(/[^\wÀ-ÿ\s]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  text = text.replace(/^\d+\s*/, '').trim();
  if (text.length < 4) return null;
  const words = text.split(/\s+/).filter((w) => w.length > 1 && !/^\d+$/.test(w));
  if (words.length < 1) return null;
  return titleCase(words.slice(0, 5).join(' '));
}

/* ------------------------------------------------------------------ */
/* Parsing de extrato                                                  */
/* ------------------------------------------------------------------ */

interface MoneyHit {
  raw: string;
  value: number;
  index: number;
  marker: 'C' | 'D' | null;
  negative: boolean;
}

function collectMoney(line: string): MoneyHit[] {
  const hits: MoneyHit[] = [];
  for (const match of line.matchAll(MONEY_TOKEN)) {
    const raw = match[0];
    const index = match.index ?? 0;
    const after = line.slice(index + raw.length, index + raw.length + 4);
    const marker = /^\s*(C|CR)\b/i.test(after)
      ? 'C'
      : /^\s*(D|DB)\b/i.test(after)
        ? 'D'
        : null;
    hits.push({
      raw,
      value: Math.abs(parseMoney(raw)),
      index,
      marker,
      negative: parseMoney(raw) < 0 || /-\s*$/.test(line.slice(Math.max(0, index - 2), index)),
    });
  }
  return hits;
}

const INFLOW_WORDS = /recebid|receb\b|\bcredito\b|\bcrédito\b|entrada|deposito|depósito|devolucao|devolução|estorno|resgate|provento|salario|salário|rendimento|reembolso|\bcred\b/i;
const OUTFLOW_WORDS = /enviad|\bdebito\b|\bdébito\b|saida|saída|pagamento|pagto|pgto|compra|saque|tarifa|taxa|boleto|retirada|aplicacao|aplicação|fatura|\bdeb\b/i;

/** Nome de pessoa: 2 a 6 palavras, só letras, sem pontuação de frase. */
const PERSON_NAME = /^[A-Za-zÀ-ÿ']{2,}(?:\s+[A-Za-zÀ-ÿ']{1,})+$/;

function extractHolderName(text: string): string | null {
  const labelled = extractLabelledName(text, /cliente|titular|nome/i);
  if (labelled) {
    const candidate = labelled.replace(/\s{2,}/g, ' ').trim();
    const words = candidate.split(/\s+/);
    if (words.length >= 2 && words.length <= 6 && PERSON_NAME.test(candidate)) {
      return candidate;
    }
  }
  const bare = text.match(/^([A-ZÀ-Ý]{2,}(?:\s+[A-ZÀ-Ý]{2,}){1,5})\s*$/m);
  if (bare?.[1] && bare[1].split(/\s+/).length >= 2) {
    return bare[1].replace(/\s{2,}/g, ' ').trim();
  }
  return null;
}

/** Lê o valor de um campo rotulado sem atravessar a quebra de linha. */
function extractLabelledName(text: string, label: RegExp): string | null {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(new RegExp(`(?:${label.source})\\s*:?\\s*([^\\n]{0,70})`, 'i'));
    if (!match) continue;
    const inline = cleanLabelValue(match[1] ?? '');
    if (isPlausibleLabelValue(inline)) return inline;
    // Carteira de Trabalho Digital põe o rótulo sozinho e o valor na linha seguinte.
    const next = cleanLabelValue(lines[i + 1] ?? '');
    if (isPlausibleLabelValue(next)) return next;
  }
  return null;
}

function cleanLabelValue(raw: string): string {
  return raw
    .replace(/\s{2,}.*$/, '')
    .replace(/[|;]+.*$/, '')
    .trim();
}

/** Rejeita continuação de frase ("de empresa do mesmo grupo econômico"). */
function isPlausibleLabelValue(value: string): boolean {
  if (value.length < 3 || value.length > 70) return false;
  if (/^(do|da|de|dos|das|no|na|em|para|com|por|que|se)\b/i.test(value)) return false;
  return /[A-Za-zÀ-ÿ]/.test(value);
}

function formatCpf(raw: string | null | undefined): string | null {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length !== 11) return raw?.trim() || null;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function extractCpf(text: string): string | null {
  const match = text.match(/\b(\d{3}\.?\d{3}\.?\d{3}-?\d{2})\b/);
  if (!match) return null;
  const digits = match[1].replace(/\D/g, '');
  if (digits.length !== 11) return null;
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

const BANK_NAMES: Array<[RegExp, string]> = [
  [/banco do brasil|\bbb\b/i, 'Banco do Brasil'],
  [/caixa econ[oô]mica|\bcef\b/i, 'Caixa Econômica Federal'],
  [/bradesco/i, 'Bradesco'],
  [/ita[uú]/i, 'Itaú'],
  [/santander/i, 'Santander'],
  [/nubank|nu pagamentos/i, 'Nubank'],
  [/banco inter|\binter\b/i, 'Banco Inter'],
  [/\bc6\b|c6 bank/i, 'C6 Bank'],
  [/picpay/i, 'PicPay'],
  [/mercado pago/i, 'Mercado Pago'],
  [/pagseguro|pagbank/i, 'PagBank'],
  [/sicoob/i, 'Sicoob'],
  [/sicredi/i, 'Sicredi'],
  [/banrisul/i, 'Banrisul'],
  [/will bank/i, 'Will Bank'],
  [/neon/i, 'Banco Neon'],
];

function extractBank(text: string): string | null {
  for (const [pattern, name] of BANK_NAMES) {
    if (pattern.test(text)) return name;
  }
  return null;
}

function extractAgencyAccount(text: string): { agency: string | null; account: string | null } {
  const agency =
    text.match(/ag[eê]ncia\s*:?\s*(\d{3,5}-?\d?)/i)?.[1] ||
    text.match(/\bag\.?\s*:?\s*(\d{3,5}-?\d?)/i)?.[1] ||
    null;
  const account =
    text.match(/(?:conta|c\/c|cc)\s*(?:corrente)?\s*:?\s*(\d{3,12}-?\d?)/i)?.[1] || null;
  return { agency, account };
}

/**
 * Layouts de extrato alinham label e valor com dezenas de espaços, então a busca
 * é feita por linha (não por regex de proximidade) reaproveitando collectMoney,
 * que já entende marcador C/D e sinal negativo.
 */
function moneyOnLabelledLine(
  text: string,
  label: RegExp,
  options?: { last?: boolean; pick?: 'first' | 'last' }
): number | null {
  const pick = options?.pick ?? 'first';
  const lines = text.split('\n');
  let found: number | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (!label.test(lines[i])) continue;
    // Valor na própria linha do rótulo ou, se ela não tiver valor, na seguinte.
    const hits = collectMoney(lines[i]);
    const target = hits.length ? hits : collectMoney(lines[i + 1] ?? '');
    if (!target.length) continue;
    const hit = pick === 'last' ? target[target.length - 1] : target[0];
    const value = hit.marker === 'D' || hit.negative ? -hit.value : hit.value;
    if (!options?.last) return value;
    found = value;
  }
  return found;
}

function extractOpeningBalance(text: string): number | null {
  return moneyOnLabelledLine(text, /saldo\s+(anterior|inicial)/i);
}

/**
 * Linhas "Total  <crédito>  <débito>  <saldo>" que o próprio banco imprime ao
 * fim de cada seção. Servem de conferência independente do que foi apurado.
 */
function extractDeclaredTotals(text: string): { credits: number; debits: number } | null {
  let credits = 0;
  let debits = 0;
  let sections = 0;
  for (const line of text.split('\n')) {
    if (!/^total\b/.test(normalize(line))) continue;
    const hits = collectMoney(line);
    if (hits.length < 3) continue;
    credits += hits[0].value;
    debits += hits[1].value;
    sections += 1;
  }
  return sections ? { credits: round2(credits), debits: round2(debits) } : null;
}

function extractClosingBalance(text: string): number | null {
  return moneyOnLabelledLine(text, /saldo\s+(final|atual)/i, { last: true });
}

function extractExplicitPeriod(text: string): { start: string | null; end: string | null } {
  const patterns = [
    /movimenta[cç][aã]o\s+entre\s*:?\s*(\d{2})\/(\d{2})\/(\d{2,4})\s*(?:e|a|at[eé])\s*(\d{2})\/(\d{2})\/(\d{2,4})/i,
    /(?:per[ií]odo|extrato de|de)\s*:?\s*(\d{2})\/(\d{2})\/(\d{2,4})\s*(?:a|at[eé]|-)\s*(\d{2})\/(\d{2})\/(\d{2,4})/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      return {
        start: toIsoDate(match[1], match[2], match[3]),
        end: toIsoDate(match[4], match[5], match[6]),
      };
    }
  }
  return { start: null, end: null };
}

export interface ParsedStatement {
  bank: string | null;
  agency: string | null;
  account: string | null;
  holder: string | null;
  cpf: string | null;
  opening_balance: number | null;
  closing_balance: number | null;
  transactions: StatementTx[];
  balances: number[];
  explicit_period: { start: string | null; end: string | null };
  declared_totals: { credits: number; debits: number } | null;
}

/** Cabeçalho repetido a cada página / rótulo de coluna — nunca é lançamento. */
function isHeaderNoise(line: string, key: string): boolean {
  if (/\(r\$\)/.test(key)) return true;
  if (/^data\s+hist/.test(key)) return true;
  if (/^(total|subtotal|resumo|extrato|periodo|folha|pagina|ag[eê]ncia|conta|nome|data|cpf|cnpj)\b/.test(key)) {
    return true;
  }
  return /^-{3,}|^={3,}/.test(line.trim());
}

/**
 * Linha de "histórico" do Bradesco/Caixa: o tipo do lançamento vem numa linha
 * própria, acima da linha que carrega data, valor e saldo.
 */
function looksLikeHistorico(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 3 || trimmed.length > 70) return false;
  if (/\d{2}\/\d{2}/.test(trimmed)) return false;
  if (/^[A-ZÀ-Ý0-9][A-ZÀ-Ý0-9 .\-/'&]{2,69}$/.test(trimmed)) return true;
  return /pix|ted\b|doc\b|dep[oó]sito|saque|transfer|pagamento|tarifa|estorno|sal[aá]rio|rendimento|compra|boleto|cheque/i.test(
    trimmed
  );
}

/**
 * Linha logo abaixo do valor, sem prefixo DES:/REM:, trazendo o favorecido
 * ("BANCO BRADESCARD S/A", "ECOVIAS FPAY"). Descarta sequenciais de terminal.
 */
function looksLikeDetail(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 2 || trimmed.length > 60) return false;
  return !/^[A-Za-z0-9]{20,}$/.test(trimmed);
}

interface RawRecord {
  date: string | null;
  values: MoneyHit[];
  /** Tipo do lançamento, quando vem em linha própria acima (Bradesco/Caixa). */
  historico: string;
  /** Texto na própria linha do valor (Banco do Brasil, Itaú, Nubank). */
  inline: string;
  party: string;
  partyDirection: TxKind | null;
}

/** Sobra o texto da linha depois de remover data, valores, marcadores e nº de documento. */
function inlineDescription(line: string): string {
  return line
    .replace(/\b\d{2}\/\d{2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(MONEY_TOKEN, ' ')
    .replace(/\s+[CD]\b/g, ' ')
    .replace(/\b\d{5,}\b/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function signedValue(hit: MoneyHit): number {
  return hit.marker === 'D' || hit.negative ? -hit.value : hit.value;
}

/**
 * Testa a hipótese "o último valor da linha é o saldo corrente".
 * Extratos com colunas Crédito/Débito/Saldo perdem a coluna vazia no
 * pdftotext, então o sinal só pode vir da variação do saldo.
 */
function balanceColumnConfirmed(records: RawRecord[], opening: number | null): boolean {
  const usable = records.filter((rec) => rec.values.length >= 2);
  if (usable.length < 3) return false;

  let hits = 0;
  let tests = 0;
  let previous = opening;
  for (const rec of usable) {
    const amount = rec.values[rec.values.length - 2].value;
    const balance = signedValue(rec.values[rec.values.length - 1]);
    if (previous !== null && amount > 0) {
      tests += 1;
      if (Math.abs(Math.abs(round2(balance - previous)) - amount) < 0.02) hits += 1;
    }
    previous = balance;
  }
  return tests >= 3 && hits / tests >= 0.7;
}

export function parseStatement(text: string, holderHint?: string | null): ParsedStatement {
  const bank = extractBank(text);
  const { agency, account } = extractAgencyAccount(text);
  const holder = extractHolderName(text) || holderHint || null;
  const cpf = extractCpf(text);
  const explicitPeriod = extractExplicitPeriod(text);

  /* --- Passo 1: monta registros, juntando histórico e contraparte --- */
  const records: RawRecord[] = [];
  const standaloneBalances: number[] = [];
  let pendingHistorico = '';
  let lastDate: string | null = null;
  let fallbackYear: string | null = explicitPeriod.start?.slice(0, 4) || null;
  let explicitOpening = extractOpeningBalance(text);
  let anchorOpening: number | null = null;

  // Registro já aberto no bloco atual: o que vier depois dele é detalhe dele,
  // o que vier antes é o histórico do próximo.
  let blockRecord: RawRecord | null = null;

  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\f/g, ' ').trim();
    if (!line) {
      pendingHistorico = '';
      blockRecord = null;
      continue;
    }

    const key = normalize(line);

    // "REM:" = remetente (dinheiro entrou) | "DES:" = destinatário (dinheiro saiu)
    const party = line.match(/^(DES|REM|Destino|Origem|Para|De)\s*:\s*(.+)$/i);
    if (party) {
      const target = blockRecord ?? records[records.length - 1];
      if (target && !target.party) {
        target.party = party[2].trim();
        target.partyDirection = /^(rem|origem|de)$/i.test(party[1]) ? 'entrada' : 'saida';
      }
      continue;
    }

    if (isHeaderNoise(line, key)) {
      pendingHistorico = '';
      blockRecord = null;
      continue;
    }

    const money = collectMoney(line);
    if (!money.length) {
      if (blockRecord) {
        if (!blockRecord.party && looksLikeDetail(line)) blockRecord.party = line.trim();
      } else if (looksLikeHistorico(line)) {
        pendingHistorico = line.trim();
      }
      continue;
    }

    // Linha de saldo isolada.
    if (/\bsaldo\b/.test(key) && money.length === 1) {
      const value = signedValue(money[0]);
      if (/saldo\s+(anterior|inicial)/.test(key)) {
        if (explicitOpening === null) explicitOpening = value;
      } else if (/saldo\s+(final|atual)/.test(key)) {
        /* âncora de fechamento, tratada por extractClosingBalance */
      } else {
        standaloneBalances.push(value);
      }
      continue;
    }

    const dateMatch = line.match(/\b(\d{2})\/(\d{2})(?:\/(\d{2,4}))?\b/);
    if (dateMatch) {
      if (dateMatch[3]) {
        fallbackYear = dateMatch[3].length === 2 ? `20${dateMatch[3]}` : dateMatch[3];
      }
      if (fallbackYear) lastDate = toIsoDate(dateMatch[1], dateMatch[2], fallbackYear);
    }

    // Âncora de abertura: linha de código de lançamento com valor zerado.
    // Só a primeira vale — o Bradesco repete a linha no topo de cada seção.
    const isAnchor =
      /cod\.?\s*lanc|saldo\s+anterior/.test(key) ||
      (money.length >= 2 && money[money.length - 2].value === 0);
    if (isAnchor) {
      if (anchorOpening === null) anchorOpening = signedValue(money[money.length - 1]);
      pendingHistorico = '';
      blockRecord = null;
      continue;
    }

    const record: RawRecord = {
      date: lastDate,
      values: money,
      historico: pendingHistorico,
      inline: inlineDescription(line),
      party: '',
      partyDirection: null,
    };
    records.push(record);
    blockRecord = record;
    pendingHistorico = '';
  }

  /* --- Passo 2: decide se há coluna de saldo e deriva o sinal dela --- */
  const openingBalance = explicitOpening ?? anchorOpening;
  const hasBalanceColumn = balanceColumnConfirmed(records, openingBalance);

  const transactions: StatementTx[] = [];
  const balances: number[] = [...standaloneBalances];
  let runningBalance = openingBalance;

  for (const rec of records) {
    const useBalance = hasBalanceColumn && rec.values.length >= 2;
    const amountHit = useBalance ? rec.values[rec.values.length - 2] : rec.values[0];
    const balanceHit = useBalance ? rec.values[rec.values.length - 1] : null;
    if (amountHit.value <= 0) continue;

    const balanceAfter = balanceHit ? signedValue(balanceHit) : null;
    const description = [rec.historico, rec.inline, rec.party]
      .filter(Boolean)
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .trim();

    let kind: TxKind;
    if (amountHit.marker === 'C') kind = 'entrada';
    else if (amountHit.marker === 'D') kind = 'saida';
    else if (amountHit.negative) kind = 'saida';
    else if (
      balanceAfter !== null &&
      runningBalance !== null &&
      Math.abs(Math.abs(round2(balanceAfter - runningBalance)) - amountHit.value) < 0.02
    ) {
      // Aritmética do saldo vence qualquer heurística de texto.
      kind = balanceAfter > runningBalance ? 'entrada' : 'saida';
    } else if (rec.partyDirection) {
      kind = rec.partyDirection;
    } else if (INFLOW_WORDS.test(description) && !OUTFLOW_WORDS.test(description)) {
      kind = 'entrada';
    } else if (OUTFLOW_WORDS.test(description)) {
      kind = 'saida';
    } else {
      kind = 'saida';
    }

    if (balanceAfter !== null) {
      balances.push(balanceAfter);
      runningBalance = balanceAfter;
    } else if (runningBalance !== null) {
      runningBalance = round2(
        kind === 'entrada' ? runningBalance + amountHit.value : runningBalance - amountHit.value
      );
    }

    transactions.push({
      date: rec.date,
      description: description || '(sem histórico)',
      counterparty: rec.party ? cleanPartyName(rec.party) : extractCounterparty(description),
      amount: round2(amountHit.value),
      kind,
      category: categorize(description, kind, holder),
      balance_after: balanceAfter,
    });
  }

  const closingBalance =
    extractClosingBalance(text) ?? (balances.length ? balances[balances.length - 1] : null);

  return {
    bank,
    agency,
    account,
    holder,
    cpf,
    opening_balance: openingBalance,
    closing_balance: closingBalance,
    transactions,
    balances,
    explicit_period: explicitPeriod,
    declared_totals: extractDeclaredTotals(text),
  };
}

/* ------------------------------------------------------------------ */
/* Holerite e vínculo                                                  */
/* ------------------------------------------------------------------ */

export function parsePayslip(text: string): PayslipInfo {
  const key = normalize(text);
  const loans: PayslipLoan[] = [];

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const lineKey = normalize(line);
    const hit = matchesAny(lineKey, LOANS);
    if (!hit) continue;
    const money = collectMoney(line);
    const amount = money.length ? Math.abs(money[money.length - 1].value) : 0;
    const label = line
      .replace(MONEY_TOKEN, ' ')
      .replace(/\s{2,}/g, ' ')
      .replace(/^\d+\s*/, '')
      .trim();
    loans.push({ label: label || titleCase(hit), amount: round2(amount) });
  }

  const grab = (label: RegExp): number | null => {
    const value = moneyOnLabelledLine(text, label, { pick: 'last' });
    return value !== null && value > 0 ? round2(value) : null;
  };

  const gross = grab(
    /total\s+(?:de\s+)?(?:proventos|vencimentos|cr[eé]ditos)|total\s+bruto|sal[aá]rio\s+bruto/i
  );
  const net = grab(
    /valor\s+l[ií]quido|l[ií]quido\s+a\s+receber|total\s+l[ií]quido|sal[aá]rio\s+l[ií]quido/i
  );
  const baseSalary = grab(
    /sal[aá]rio\s+base|sal[aá]rio\s+contratual|sal[aá]rio\s+m[eê]s|remunera[cç][aã]o\s+base/i
  );

  const employer = extractLabelledName(text, /empregador|empresa|raz[aã]o social/i);
  const reference =
    text.match(/(?:compet[eê]ncia|refer[eê]ncia|m[eê]s\/ano)\s*:?\s*([\w/\-.]{4,20})/i)?.[1]?.trim() ||
    null;

  return {
    employer,
    gross,
    net,
    base_salary: baseSalary,
    loans,
    has_loan: loans.length > 0 || /consignad|emprestimo/.test(key),
    reference,
  };
}

export function parseEmployment(text: string): EmploymentInfo {
  const employer = extractLabelledName(text, /empregador|empresa|raz[aã]o social|contratante/i);
  const since =
    text.match(/(?:admiss[aã]o|admitido em|data de admiss[aã]o|desde)\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1] ||
    // Carteira de Trabalho Digital inverte a ordem: "01/11/2013 - Admissão".
    text.match(/(\d{2}\/\d{2}\/\d{4})\s*-\s*admiss[aã]o/i)?.[1] ||
    null;
  // "Salário contratual" traz o valor vigente; o histórico de anotações lista os
  // antigos, então o primeiro rótulo vale mais que o último.
  const salary =
    moneyOnLabelledLine(text, /sal[aá]rio\s+contratual/i) ??
    moneyOnLabelledLine(text, /sal[aá]rio|remunera[cç][aã]o/i, { pick: 'last' });
  const key = normalize(text);
  const active = /demiss|rescis|desligamento|baixa/.test(key)
    ? false
    : /admiss|ativo|em vigor|vinculo ativo/.test(key)
      ? true
      : null;

  return {
    employer,
    since,
    salary: salary !== null && salary > 0 ? round2(salary) : null,
    active,
  };
}

/* ------------------------------------------------------------------ */
/* Construção do relatório                                             */
/* ------------------------------------------------------------------ */

const LOW_BALANCE_THRESHOLD = 10;

function monthsBetween(start: string | null, end: string | null): number {
  if (!start || !end) return 1;
  const from = new Date(`${start}T00:00:00Z`).getTime();
  const to = new Date(`${end}T00:00:00Z`).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return 1;
  const days = (to - from) / 86_400_000 + 1;
  return Math.max(1, Math.round((days / 30.44) * 10) / 10);
}

function flag(
  txs: StatementTx[],
  predicate: (tx: StatementTx) => boolean,
  note?: string
): IndicatorFlag {
  const matched = txs.filter(predicate);
  const total = round2(matched.reduce((sum, tx) => sum + tx.amount, 0));
  const details = matched
    .slice(0, 12)
    .map((tx) => `${formatBrDate(tx.date) || 's/data'} · ${tx.description} · ${formatBRL(tx.amount)}`);
  return {
    found: matched.length > 0,
    total,
    count: matched.length,
    details,
    note: matched.length ? note : undefined,
  };
}

function assessPredictability(
  txs: StatementTx[],
  months: number,
  topShare: number,
  salaryFound: boolean
): { level: Predictability; reason: string } {
  const inflows = txs.filter((tx) => tx.kind === 'entrada');
  const recurring = inflows.filter(
    (tx) => tx.category === 'salario' || tx.category === 'beneficio'
  );

  if (salaryFound && recurring.length >= Math.floor(months)) {
    return {
      level: 'ALTA',
      reason: 'Crédito recorrente de salário/benefício identificado no período.',
    };
  }

  const amounts = inflows.map((tx) => tx.amount);
  const mean = amounts.length ? amounts.reduce((a, b) => a + b, 0) / amounts.length : 0;
  const variance = amounts.length
    ? amounts.reduce((sum, value) => sum + (value - mean) ** 2, 0) / amounts.length
    : 0;
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
  const pixShare = inflows.length
    ? inflows.filter((tx) => tx.category === 'pix_recebido').length / inflows.length
    : 0;

  if (!salaryFound && (topShare > 30 || cv > 0.8 || pixShare > 0.7)) {
    return {
      level: 'BAIXA',
      reason:
        'Sem crédito salarial reconhecível; entradas concentradas e de valores irregulares (Pix de pessoas físicas).',
    };
  }
  if (salaryFound) {
    return {
      level: 'MEDIA',
      reason: 'Crédito salarial identificado, porém sem recorrência completa no período.',
    };
  }
  return {
    level: 'MEDIA',
    reason: 'Entradas sem origem salarial comprovada, mas com dispersão moderada.',
  };
}

export interface BuildReportInput {
  statementText: string;
  payslipText?: string;
  employmentText?: string;
  clientNameHint?: string | null;
  cpfHint?: string | null;
}

export function buildFinancialReport(input: BuildReportInput): FinancialReport {
  const warnings: string[] = [];
  const statement = parseStatement(input.statementText, input.clientNameHint);
  const txs = statement.transactions;

  const inflows = txs.filter((tx) => tx.kind === 'entrada');
  const outflows = txs.filter((tx) => tx.kind === 'saida');

  const totalInflows = round2(inflows.reduce((sum, tx) => sum + tx.amount, 0));
  const totalOutflows = round2(outflows.reduce((sum, tx) => sum + tx.amount, 0));
  const result = round2(totalInflows - totalOutflows);

  // Receita efetiva: remove o que não é renda (transferência própria, depósito sem
  // origem econômica e estorno), conforme critério operacional do relatório.
  const exclusionCategories: TxCategory[] = [
    'transferencia_propria',
    'deposito_dinheiro',
    'estorno',
  ];
  const exclusions = inflows.filter((tx) => exclusionCategories.includes(tx.category));
  const exclusionTotal = round2(exclusions.reduce((sum, tx) => sum + tx.amount, 0));
  const effectiveIncome = round2(totalInflows - exclusionTotal);

  const incomeExclusions = exclusionCategories
    .map((category) => {
      const subset = exclusions.filter((tx) => tx.category === category);
      if (!subset.length) return null;
      const labels: Record<string, string> = {
        transferencia_propria: 'Transferência entre contas próprias',
        deposito_dinheiro: 'Depósito em dinheiro sem origem econômica identificada',
        estorno: 'Estorno / devolução',
      };
      return {
        label: labels[category] || category,
        amount: round2(subset.reduce((sum, tx) => sum + tx.amount, 0)),
      };
    })
    .filter((item): item is { label: string; amount: number } => item !== null);

  const dates = txs.map((tx) => tx.date).filter((d): d is string => Boolean(d)).sort();
  const periodStart = statement.explicit_period.start || dates[0] || null;
  const periodEnd = statement.explicit_period.end || dates[dates.length - 1] || null;
  const months = monthsBetween(periodStart, periodEnd);

  const bySource = new Map<string, number>();
  for (const tx of inflows) {
    if (exclusionCategories.includes(tx.category)) continue;
    const name = tx.counterparty || tx.description.slice(0, 40);
    bySource.set(name, round2((bySource.get(name) || 0) + tx.amount));
  }
  const topInflows = [...bySource.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, total]) => ({
      name,
      total,
      share_pct: totalInflows > 0 ? round2((total / totalInflows) * 100) : 0,
    }));
  const topShare = topInflows[0]?.share_pct || 0;

  const gambling = flag(txs, (tx) => tx.category === 'apostas');
  const loans = flag(txs, (tx) => tx.category === 'emprestimo');
  const overdraft = flag(txs, (tx) => tx.category === 'cheque_especial');
  const discretionary = flag(
    txs,
    (tx) => tx.kind === 'saida' && tx.category === 'discricionario'
  );
  const salaryCredit = flag(
    txs,
    (tx) => tx.kind === 'entrada' && (tx.category === 'salario' || tx.category === 'beneficio')
  );
  const financialInstitutions = flag(
    txs,
    (tx) => tx.kind === 'saida' && tx.category === 'instituicao_financeira',
    'Natureza a validar: o extrato não permite concluir se é empréstimo, financiamento ou cartão.'
  );

  const negativeBalances = statement.balances.filter((balance) => balance < 0);
  const negativeBalance: IndicatorFlag = {
    found: negativeBalances.length > 0,
    total: negativeBalances.length ? round2(Math.min(...negativeBalances)) : 0,
    count: negativeBalances.length,
    details: negativeBalances.slice(0, 10).map((balance) => `Saldo ${formatBRL(balance)}`),
  };

  const closingShown = statement.balances.length;
  const closingBelow = statement.balances.filter(
    (balance) => balance < LOW_BALANCE_THRESHOLD
  ).length;

  const commitmentPct = totalInflows > 0 ? round2((totalOutflows / totalInflows) * 100) : 0;

  const { level: predictability, reason: predictabilityReason } = assessPredictability(
    txs,
    months,
    topShare,
    salaryCredit.found
  );

  /* Classificação descritiva: pontuação de atenção, não decisão de crédito. */
  let score = 0;
  const reasons: string[] = [];

  if (commitmentPct > 100) {
    score += 2;
    reasons.push('saídas acima das entradas');
  } else if (commitmentPct > 85) {
    score += 1;
    reasons.push('comprometimento elevado das entradas');
  }
  if (result < 0) score += 1;
  if (gambling.found) {
    const share = totalInflows > 0 ? (gambling.total / totalInflows) * 100 : 0;
    score += share > 3 ? 4 : 3;
    reasons.push('movimentação com casas de apostas');
  }
  if (negativeBalance.found) {
    score += 2;
    reasons.push('saldo negativo no período');
  }
  if (overdraft.found) {
    score += 1;
    reasons.push('uso de cheque especial/limite');
  }
  if (predictability === 'BAIXA') {
    score += 2;
    reasons.push('baixa previsibilidade das entradas');
  } else if (predictability === 'MEDIA') {
    score += 1;
  }
  if (closingShown > 0 && closingBelow / closingShown >= 0.4) {
    score += 1;
    reasons.push('saldo frequentemente muito baixo');
  }
  if (loans.found && totalInflows > 0 && loans.total / totalInflows > 0.3) {
    score += 1;
    reasons.push('parcelas de empréstimo relevantes frente às entradas');
  }

  const grade: FinancialGrade =
    score <= 1 ? 'A' : score <= 3 ? 'B' : score <= 6 ? 'C' : score <= 9 ? 'D' : 'E';

  const payslip = input.payslipText ? parsePayslip(input.payslipText) : null;
  const employment = input.employmentText ? parseEmployment(input.employmentText) : null;

  const computedClosing =
    statement.opening_balance !== null
      ? round2(statement.opening_balance + totalInflows - totalOutflows)
      : null;
  const difference =
    computedClosing !== null && statement.closing_balance !== null
      ? round2(computedClosing - statement.closing_balance)
      : null;
  const balanceReconciled = difference !== null && Math.abs(difference) < 0.05;

  // Conferência independente: os totais que o banco imprime por seção.
  const declared = statement.declared_totals;
  const totalsMatch = declared
    ? Math.abs(declared.credits - totalInflows) < 0.05 &&
      Math.abs(declared.debits - totalOutflows) < 0.05
    : null;
  const reconciled = balanceReconciled || totalsMatch === true;

  if (!txs.length) warnings.push('Nenhum lançamento foi reconhecido no extrato.');
  if (statement.opening_balance === null) warnings.push('Saldo anterior não localizado no extrato.');
  if (difference !== null && !balanceReconciled && totalsMatch !== true) {
    warnings.push(
      `Reconciliação divergiu em ${formatBRL(difference)} — confira o extrato manualmente.`
    );
  }
  if (totalsMatch === false) {
    warnings.push(
      `Totais apurados divergem dos totais impressos no extrato ` +
        `(banco: ${formatBRL(declared!.credits)} de crédito e ${formatBRL(declared!.debits)} de débito).`
    );
  }
  if (!statement.bank) warnings.push('Banco não identificado no documento.');

  const parseQuality: FinancialReport['parse_quality'] = !txs.length
    ? 'baixa'
    : reconciled
      ? 'alta'
      : difference === null && totalsMatch === null
        ? 'media'
        : 'baixa';

  return {
    has_statement: txs.length > 0,
    client_name: statement.holder || input.clientNameHint || null,
    // CTPS e holerite trazem o CPF impresso; o extrato raramente traz.
    cpf:
      statement.cpf ||
      extractCpf(input.employmentText || '') ||
      extractCpf(input.payslipText || '') ||
      formatCpf(input.cpfHint) ||
      null,
    bank: statement.bank,
    agency: statement.agency,
    account: statement.account,
    period_start: formatBrDate(periodStart),
    period_end: formatBrDate(periodEnd),
    period_months: months,
    analyzed_at: new Date().toISOString(),

    total_inflows: totalInflows,
    effective_income: effectiveIncome,
    total_outflows: totalOutflows,
    result,
    avg_monthly_inflows: round2(totalInflows / months),
    avg_monthly_outflows: round2(totalOutflows / months),
    commitment_pct: commitmentPct,

    gambling,
    financial_institutions: financialInstitutions,
    loans,
    negative_balance: negativeBalance,
    overdraft,
    discretionary,
    salary_credit: salaryCredit,

    predictability,
    predictability_reason: predictabilityReason,
    grade,
    grade_reason: reasons.length
      ? reasons.join(' + ')
      : 'Movimentação sem pontos de atenção relevantes identificados.',
    grade_score: score,

    closing_balances_shown: closingShown,
    closing_balances_below_threshold: closingBelow,
    low_balance_threshold: LOW_BALANCE_THRESHOLD,

    top_inflows: topInflows,
    income_exclusions: incomeExclusions,
    income_criteria: incomeExclusions.length
      ? `Critério operacional: entradas de terceiros, excluindo ${incomeExclusions
          .map((item) => `${item.label.toLowerCase()} de ${formatBRL(item.amount)}`)
          .join(', ')}. A natureza salarial/comercial dessas entradas não está comprovada.`
      : 'Critério operacional: total de entradas de terceiros, sem exclusões identificadas.',

    reconciliation: {
      opening_balance: statement.opening_balance,
      closing_balance: statement.closing_balance,
      computed_closing: computedClosing,
      difference,
      ok: reconciled,
    },

    transactions: txs,
    transactions_count: txs.length,
    payslip,
    employment,

    parse_quality: parseQuality,
    warnings,
  };
}
