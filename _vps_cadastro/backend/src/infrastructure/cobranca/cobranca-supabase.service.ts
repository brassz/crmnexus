import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import ws from 'ws';
import type { CobrancaCompanyConfig, CobrancaCompanyId } from '../../shared/constants/cobranca-companies.js';
import { COBRANCA_COMPANY_DEFS } from '../../shared/constants/cobranca-companies.js';
import type {
  CobrancaCompanyExport,
  CobrancaExportItem,
  CobrancaExportSummary,
  CobrancaFetchFilter,
  CobrancaPixKey,
} from '../../shared/types/cobranca.types.js';
import type {
  ClientLookupResult,
  PosLoanChoiceItem,
  PosOpenLoansResult,
} from '../../shared/types/cobranca-client.types.js';
import type {
  InfoClientMatch,
  InfoLoanSummary,
  InfoPaymentSummary,
} from '../../shared/types/info-assistant.types.js';
import { calendarDate, todayBrazil, tomorrowBrazil } from './date-brazil.js';
import {
  buildLembreteNovo24hrsMessage,
  normalizePhone,
} from './cobranca-messages.js';
import {
  calculateFine,
  calculateLoanBalances,
  getCapitalBase,
  getChargeType,
} from './loan-calculator.js';
import { resolveClientCity } from '../../shared/constants/setor-rotas.js';

/** Statuses consideráveis "em aberto" em qualquer empresa (inclui due_today do app de empréstimos). */
const OPEN_LOAN_STATUSES = ['active', 'overdue', 'partial_paid', 'due_today'] as const;

/** Parent installment ainda cobrável (não finalizado). */
const OPEN_INSTALLMENT_STATUS_SET = new Set([
  'active',
  'overdue',
  'partial_paid',
  'pending',
]);

type NormalizedCobrancaFilter = Required<
  Pick<CobrancaFetchFilter, 'active' | 'overdue' | 'due_today' | 'installment'>
> &
  Pick<CobrancaFetchFilter, 'date_from' | 'date_to'>;

/** Aplica o mesmo recorte de calendário BR usado nos empréstimos. */
function matchesDueDateFilter(
  dueDateRaw: string,
  today: string,
  filter: NormalizedCobrancaFilter
): boolean {
  const due = calendarDate(dueDateRaw);
  if (!due) return false;

  if (filter.date_from && filter.date_to) {
    return due >= calendarDate(filter.date_from) && due <= calendarDate(filter.date_to);
  }

  const { active, overdue, due_today } = filter;
  if (!active && !overdue && !due_today) {
    // Só parcelamentos sem flags de data → todas as pendentes
    return true;
  }

  const isOverdue = due < today;
  const isToday = due === today;
  const isFuture = due > today;
  if (isOverdue && overdue) return true;
  if (isToday && due_today) return true;
  if (isFuture && active) return true;
  return false;
}

type LoanClientEmbed = {
  name: string;
  phone: string | null;
  cpf?: string | null;
  address?: string | null;
  endereco?: string | null;
  instagram?: string | null;
  facebook?: string | null;
};

interface LoanRow {
  id: string;
  client_id: string;
  amount: number;
  original_amount: number | null;
  interest_rate: number;
  due_date: string;
  loan_date?: string | null;
  status: string;
  clients: LoanClientEmbed | LoanClientEmbed[] | null;
}

interface InstallmentPaymentRow {
  id: string;
  installment_id: string;
  installment_number: number;
  amount: number;
  due_date: string;
  paid_amount: number | null;
  status: string;
  /** Ausente em Imperatriz / Unaí — multa calculada no CRM */
  fine_amount?: number | null;
}

interface InstallmentRow {
  id: string;
  client_id: string;
  loan_id?: string | null;
  installment_amount: number;
  total_installments: number;
  status: string;
}

interface WeeklyInstallmentRow {
  id: string;
  loan_id: string;
  week_number: number;
  due_date: string;
  amount: number;
  status: string;
  paid_at?: string | null;
  payment_id?: string | null;
}

function unwrapClient(clients: LoanRow['clients']): LoanClientEmbed | null {
  if (!clients) return null;
  if (Array.isArray(clients)) return clients[0] || null;
  return clients;
}

function clientAddressFromEmbed(client: LoanClientEmbed | null | undefined): string | null {
  if (!client) return null;
  const raw = (client.address || client.endereco || '').trim();
  return raw || null;
}

interface PaymentRow {
  loan_id: string;
  amount: number;
  payment_type: string | null;
  created_at: string;
}

interface PixKeyRow {
  bank_name: string;
  pix_key_type: string;
  pix_key: string;
  account_holder: string;
}

interface ClientRow {
  id: string;
  name: string;
  phone: string | null;
  cpf: string | null;
  address?: string | null;
  street?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
  neighborhood?: string | null;
  complement?: string | null;
  endereco?: string | null;
  cidade?: string | null;
  bairro?: string | null;
  cep?: string | null;
  uf?: string | null;
}

interface ClientLoanRow {
  id: string;
  client_id: string;
  amount: number;
  original_amount: number | null;
  interest_rate: number;
  due_date: string;
  status: string;
}

function normalizeCpfDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

function cpfMatches(stored: string | null | undefined, digits: string): boolean {
  if (!stored) return false;
  return normalizeCpfDigits(stored) === digits;
}

function phoneMatchesClient(stored: string | null | undefined, phone: string): boolean {
  if (!phone || !stored) return false;
  const a = normalizePhone(stored);
  const b = normalizePhone(phone);
  if (!a || !b) return false;
  return a === b || a.endsWith(b.slice(-11)) || b.endsWith(a.slice(-11));
}

function normalizeNameKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function nameMatchesClient(stored: string | null | undefined, queryName: string): boolean {
  if (!stored || !queryName) return false;
  const full = normalizeNameKey(stored);
  const q = normalizeNameKey(queryName);
  if (!full || !q) return false;
  if (full.includes(q) || q.includes(full)) return true;
  const tokens = q.split(' ').filter((t) => t.length >= 2);
  if (!tokens.length) return false;
  return tokens.every((t) => full.includes(t));
}

function formatClientAddress(client: ClientRow): string | null {
  const parts = [
    client.address || client.endereco || client.street,
    client.neighborhood || client.bairro,
    client.complement,
    client.city || client.cidade,
    client.state || client.uf,
    client.zip_code || client.cep,
  ]
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

export class CobrancaSupabaseService {
  private clients = new Map<CobrancaCompanyId, SupabaseClient>();

  constructor(private companies: CobrancaCompanyConfig[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const clientOptions: any = {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { transport: ws },
    };

    for (const company of companies) {
      this.clients.set(
        company.id,
        createClient(company.supabaseUrl, company.supabaseAnonKey, clientOptions)
      );
    }
  }

  private getClient(companyId: CobrancaCompanyId): SupabaseClient {
    const client = this.clients.get(companyId);
    if (!client) throw new Error(`Empresa ${companyId} não configurada`);
    return client;
  }

  private getDef(companyId: CobrancaCompanyId) {
    return COBRANCA_COMPANY_DEFS.find((c) => c.id === companyId);
  }

  private pickPix(pixKeys: PixKeyRow[], company: CobrancaCompanyConfig) {
    const first = pixKeys[0];
    if (!first) return null;
    return {
      bank: first.bank_name || 'PIX',
      holder: company.fixedPixHolder || first.account_holder || '',
      key: first.pix_key,
      tipo: first.pix_key_type,
    };
  }

  private mapPixKeys(rows: PixKeyRow[]): CobrancaPixKey[] {
    return rows.map((row) => ({
      chave: row.pix_key,
      tipo: row.pix_key_type,
      titular: row.account_holder,
      banco: row.bank_name,
    }));
  }

  /**
   * Normaliza filtros. Sem parâmetros → mantém comportamento legado (só vence hoje).
   */
  private normalizeFilter(filter?: CobrancaFetchFilter): NormalizedCobrancaFilter {
    const hasRange = Boolean(filter?.date_from && filter?.date_to);
    const hasAnyFlag =
      filter?.active === true ||
      filter?.overdue === true ||
      filter?.due_today === true ||
      filter?.installment === true;

    if (!filter || (!hasAnyFlag && !hasRange)) {
      return { active: false, overdue: false, due_today: true, installment: false };
    }

    return {
      active: filter.active === true,
      overdue: filter.overdue === true,
      due_today: filter.due_today === true,
      installment: filter.installment === true,
      date_from: hasRange ? calendarDate(filter.date_from) : undefined,
      date_to: hasRange ? calendarDate(filter.date_to) : undefined,
    };
  }

  /** Pagina consultas PostgREST (limite padrão ~1000). */
  private async fetchPaged<T>(
    runPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
  ): Promise<T[]> {
    const pageSize = 1000;
    const all: T[] = [];
    let from = 0;
    for (;;) {
      const { data, error } = await runPage(from, from + pageSize - 1);
      if (error) throw new Error(error.message);
      if (!data?.length) break;
      all.push(...data);
      if (data.length < pageSize) break;
      from += pageSize;
    }
    return all;
  }

  private async fetchByIdsInChunks<T>(
    ids: string[],
    chunkSize: number,
    runChunk: (chunk: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
  ): Promise<T[]> {
    const all: T[] = [];
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const { data, error } = await runChunk(chunk);
      if (error) throw new Error(error.message);
      if (data?.length) all.push(...data);
    }
    return all;
  }

  async fetchCompany(
    company: CobrancaCompanyConfig,
    filter?: CobrancaFetchFilter
  ): Promise<CobrancaCompanyExport> {
    const fetched_at = new Date().toISOString();
    const def = this.getDef(company.id);
    const normalized = this.normalizeFilter(filter);

    try {
      const db = this.getClient(company.id);
      const today = todayBrazil();

      const { data: pixRows, error: pixError } = await db
        .from('pix_keys')
        .select('bank_name, pix_key_type, pix_key, account_holder')
        .eq('is_active', true)
        .order('bank_name');

      if (pixError) throw new Error(pixError.message);

      const pixKeys = (pixRows || []) as PixKeyRow[];
      const pix =
        this.pickPix(pixKeys, company) ||
        ({ bank: '', holder: '', key: '', tipo: undefined } as const);
      const missingPix = !pix.key;
      if (missingPix) {
        console.warn(`[Cobrança] ${company.id}: nenhuma chave PIX ativa — listando sem PIX`);
      }

      const items: CobrancaExportItem[] = [];
      const wantsLoans =
        Boolean(normalized.date_from && normalized.date_to) ||
        normalized.active ||
        normalized.overdue ||
        normalized.due_today;
      // Parcelamentos: flag explícita OU mesmo recorte dos empréstimos (overview / disparo)
      const wantsInstallments = normalized.installment || wantsLoans;
      const brand = def?.brand || company.label;

      if (wantsLoans) {
        items.push(
          ...(await this.fetchLoanItems(db, company, brand, pix, today, normalized))
        );
      }

      let installmentWarning: string | undefined;
      if (wantsInstallments) {
        try {
          items.push(
            ...(await this.fetchInstallmentItems(db, company, brand, pix, today, normalized))
          );
        } catch (err) {
          installmentWarning =
            err instanceof Error ? err.message : 'Erro ao carregar parcelamentos';
          console.warn(`[Cobrança] ${company.id} installments:`, installmentWarning);
        }
        // Unaí: parcelas semanais
        if (company.id === 'empresa5') {
          try {
            items.push(
              ...(await this.fetchWeeklyInstallmentItems(
                db,
                company,
                brand,
                pix,
                today,
                normalized
              ))
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Erro ao carregar parcelas semanais';
            console.warn(`[Cobrança] ${company.id} weekly:`, msg);
            installmentWarning = installmentWarning ? `${installmentWarning}; ${msg}` : msg;
          }
        }
      }

      items.sort(
        (a, b) => a.due_date.localeCompare(b.due_date) || a.client_name.localeCompare(b.client_name)
      );

      return {
        company: company.id,
        company_label: company.label,
        pix_keys: this.mapPixKeys(pixKeys),
        items,
        fetched_at,
        // Só surfaca erro de parcelamento se a empresa ficou sem nenhum item
        ...(installmentWarning && items.length === 0
          ? { error: installmentWarning }
          : missingPix && items.length === 0
            ? { error: 'Nenhuma chave PIX ativa encontrada' }
            : missingPix
              ? { error: 'Nenhuma chave PIX ativa encontrada (lista parcial sem PIX)' }
              : {}),
      };
    } catch (err) {
      return {
        company: company.id,
        company_label: company.label,
        pix_keys: [],
        items: [],
        fetched_at,
        error: err instanceof Error ? err.message : 'Erro ao consultar Supabase',
      };
    }
  }

  private applyLoanDateFilter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    query: any,
    today: string,
    filter: NormalizedCobrancaFilter
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): any {
    if (filter.date_from && filter.date_to) {
      return query.gte('due_date', filter.date_from).lte('due_date', filter.date_to);
    }

    const { active, overdue, due_today } = filter;
    // Ativos + vencidos + vence hoje = todos os empréstimos abertos
    if (active && overdue && due_today) return query;
    if (active && overdue) return query.neq('due_date', today);
    if (active && due_today) return query.gte('due_date', today);
    if (overdue && due_today) return query.lte('due_date', today);
    if (active) return query.gt('due_date', today);
    if (overdue) return query.lt('due_date', today);
    if (due_today) return query.eq('due_date', today);
    return null;
  }

  /** Empréstimos com parcelamento mensal ativo — cobrança deve ir pela parcela. */
  private async fetchLoanIdsWithActiveInstallment(db: SupabaseClient): Promise<Set<string>> {
    try {
      const rows = await this.fetchPaged<{ loan_id: string | null }>((from, to) =>
        db
          .from('installments')
          .select('loan_id')
          .eq('status', 'active')
          .not('loan_id', 'is', null)
          .range(from, to)
      );
      return new Set(
        rows.map((r) => r.loan_id).filter((id): id is string => Boolean(id))
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Coluna/tabela ausente em algum projeto — não bloqueia cobrança de loans
      if (/Could not find|schema cache|column/i.test(message)) return new Set();
      throw err;
    }
  }

  /** Unaí: loans com parcela semanal pendente não entram na cobrança do loan “pai”. */
  private async fetchLoanIdsWithPendingWeekly(
    db: SupabaseClient,
    companyId: string
  ): Promise<Set<string>> {
    if (companyId !== 'empresa5') return new Set();
    try {
      const rows = await this.fetchPaged<{ loan_id: string }>((from, to) =>
        db
          .from('loan_weekly_installments')
          .select('loan_id')
          .eq('status', 'pending')
          .range(from, to)
      );
      return new Set(rows.map((r) => r.loan_id).filter(Boolean));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/Could not find|schema cache/i.test(message)) return new Set();
      throw err;
    }
  }

  private async fetchLoanItems(
    db: SupabaseClient,
    company: CobrancaCompanyConfig,
    brand: string,
    pix: { bank: string; holder: string; key: string; tipo?: string },
    today: string,
    filter: NormalizedCobrancaFilter
  ): Promise<CobrancaExportItem[]> {
    const tomorrow = tomorrowBrazil();
    const [excludedInstallment, excludedWeekly] = await Promise.all([
      this.fetchLoanIdsWithActiveInstallment(db),
      this.fetchLoanIdsWithPendingWeekly(db, company.id),
    ]);
    const excludedLoanIds = new Set([...excludedInstallment, ...excludedWeekly]);

    let loans: LoanRow[] = [];
    try {
      loans = await this.fetchPaged<LoanRow>((from, to) => {
        let query = db
          .from('loans')
          .select(
            'id, client_id, amount, original_amount, interest_rate, due_date, loan_date, status, clients(name, phone, cpf, address, endereco, instagram, facebook)'
          )
          .in('status', [...OPEN_LOAN_STATUSES]);

        query = this.applyLoanDateFilter(query, today, filter);
        if (!query) {
          return Promise.resolve({ data: [], error: null });
        }
        return query.order('due_date').range(from, to);
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Colunas de endereço/redes ou loan_date podem faltar em algum projeto
      if (!/column|schema cache/i.test(message)) throw err;
      try {
        loans = await this.fetchPaged<LoanRow>((from, to) => {
          let query = db
            .from('loans')
            .select(
              'id, client_id, amount, original_amount, interest_rate, due_date, loan_date, status, clients(name, phone, cpf, address)'
            )
            .in('status', [...OPEN_LOAN_STATUSES]);

          query = this.applyLoanDateFilter(query, today, filter);
          if (!query) {
            return Promise.resolve({ data: [], error: null });
          }
          return query.order('due_date').range(from, to);
        });
      } catch {
        loans = await this.fetchPaged<LoanRow>((from, to) => {
          let query = db
            .from('loans')
            .select(
              'id, client_id, amount, original_amount, interest_rate, due_date, status, clients(name, phone, cpf, address)'
            )
            .in('status', [...OPEN_LOAN_STATUSES]);

          query = this.applyLoanDateFilter(query, today, filter);
          if (!query) {
            return Promise.resolve({ data: [], error: null });
          }
          return query.order('due_date').range(from, to);
        });
      }
    }

    const openLoans = loans.filter((loan) => {
      if (excludedLoanIds.has(loan.id)) return false;
      return matchesDueDateFilter(loan.due_date, today, filter);
    });

    if (!openLoans.length) return [];

    const loanIds = openLoans.map((l) => l.id);

    const payments = await this.fetchByIdsInChunks<PaymentRow>(loanIds, 200, (chunk) =>
      db
        .from('payments')
        .select('loan_id, amount, payment_type, created_at')
        .in('loan_id', chunk)
        .order('created_at')
    );

    const waivers = await this.fetchByIdsInChunks<{ loan_id: string; waive_date: string }>(
      loanIds,
      200,
      (chunk) =>
        db.from('loan_fine_waivers').select('loan_id, waive_date').in('loan_id', chunk)
    );

    const paymentsByLoan = new Map<string, PaymentRow[]>();
    for (const p of (payments || []) as PaymentRow[]) {
      const list = paymentsByLoan.get(p.loan_id) || [];
      list.push(p);
      paymentsByLoan.set(p.loan_id, list);
    }

    const waiversByLoan = new Map<string, Set<string>>();
    for (const w of waivers || []) {
      const set = waiversByLoan.get(w.loan_id) || new Set<string>();
      set.add(calendarDate(w.waive_date));
      waiversByLoan.set(w.loan_id, set);
    }

    const items: CobrancaExportItem[] = [];

    for (const loan of openLoans) {
      const dueDate = calendarDate(loan.due_date);
      const loanDate = calendarDate(loan.loan_date) || null;
      const capitalBase = getCapitalBase(loan.amount, loan.original_amount);
      const balances = calculateLoanBalances(
        capitalBase,
        loan.interest_rate,
        paymentsByLoan.get(loan.id) || []
      );
      const fine = calculateFine(dueDate, today, waiversByLoan.get(loan.id) || new Set());
      const total = balances.totalSemMulta + fine;
      const chargeType = getChargeType(dueDate, today, tomorrow);

      const client = unwrapClient(loan.clients);
      const clientName = client?.name?.trim() || 'Cliente';
      const clientPhone = normalizePhone(client?.phone);

      const message_text = buildLembreteNovo24hrsMessage({
        clientName,
        companyLabel: brand,
        dueDate,
        capital: balances.capitalRestante,
        interest: balances.aluguelRestante,
        pixKey: pix.key,
        pixHolder: pix.holder,
      });

      const loanPayments = paymentsByLoan.get(loan.id) || [];
      const lastPaymentAt = loanPayments.length
        ? [...loanPayments].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
            ?.created_at || null
        : null;

      items.push({
        message_text,
        amounts: {
          total,
          capital: balances.capitalRestante,
          juros: balances.aluguelRestante,
          multa: fine,
        },
        pix: {
          banco: pix.bank,
          titular: pix.holder,
          chave: pix.key,
          tipo: pix.tipo,
        },
        client_name: clientName,
        client_phone: clientPhone,
        client_cpf: client?.cpf || null,
        client_id: loan.client_id,
        address: clientAddressFromEmbed(client),
        loan_id: loan.id,
        due_date: dueDate,
        loan_date: loanDate,
        source: 'loan',
        installment: {
          loan_id: loan.id,
          charge_type: chargeType,
          db_status: loan.status,
        },
        last_payment_at: lastPaymentAt,
      });
    }

    return items;
  }

  /** Aplica recorte de due_date no query PostgREST de parcelas. */
  private applyInstallmentPaymentDateFilter(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    query: any,
    today: string,
    filter: NormalizedCobrancaFilter
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): any {
    if (filter.date_from && filter.date_to) {
      return query.gte('due_date', filter.date_from).lte('due_date', filter.date_to);
    }
    if (!(filter.active || filter.overdue || filter.due_today)) return query;
    if (!filter.active && !filter.overdue && filter.due_today) {
      return query.eq('due_date', today);
    }
    if (!filter.active && filter.overdue && !filter.due_today) {
      return query.lt('due_date', today);
    }
    if (filter.active && !filter.overdue && !filter.due_today) {
      return query.gt('due_date', today);
    }
    if (!filter.active && filter.overdue && filter.due_today) {
      return query.lte('due_date', today);
    }
    if (filter.active && !filter.overdue && filter.due_today) {
      return query.gte('due_date', today);
    }
    return query;
  }

  private async fetchInstallmentPaymentsPaged(
    db: SupabaseClient,
    today: string,
    filter: NormalizedCobrancaFilter,
    includeFineAmount: boolean
  ): Promise<InstallmentPaymentRow[]> {
    return this.fetchPaged<InstallmentPaymentRow>((from, to) => {
      // Select tipado (string dinâmica quebra o genérico do supabase-js)
      const base = includeFineAmount
        ? db
            .from('installment_payments')
            .select(
              'id, installment_id, installment_number, amount, due_date, paid_amount, status, fine_amount'
            )
        : db
            .from('installment_payments')
            .select(
              'id, installment_id, installment_number, amount, due_date, paid_amount, status'
            );

      const query = this.applyInstallmentPaymentDateFilter(
        base.eq('status', 'pending').order('due_date').range(from, to),
        today,
        filter
      );
      // Cast: schemas sem fine_amount retornam o mesmo shape operacional
      return query as unknown as PromiseLike<{
        data: InstallmentPaymentRow[] | null;
        error: { message: string } | null;
      }>;
    });
  }

  private async fetchInstallmentItems(
    db: SupabaseClient,
    _company: CobrancaCompanyConfig,
    brand: string,
    pix: { bank: string; holder: string; key: string; tipo?: string },
    today: string,
    filter: NormalizedCobrancaFilter
  ): Promise<CobrancaExportItem[]> {
    const tomorrow = tomorrowBrazil();
    let payments: InstallmentPaymentRow[] = [];

    try {
      payments = await this.fetchInstallmentPaymentsPaged(db, today, filter, true);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/Could not find the table|schema cache/i.test(message)) return [];
      // Imperatriz / Unaí / schemas antigos: sem coluna fine_amount
      if (/fine_amount|column .* does not exist/i.test(message)) {
        try {
          payments = await this.fetchInstallmentPaymentsPaged(db, today, filter, false);
        } catch (err2) {
          const message2 = err2 instanceof Error ? err2.message : String(err2);
          if (/Could not find the table|schema cache/i.test(message2)) return [];
          throw err2;
        }
      } else {
        throw err;
      }
    }

    const paymentRows = payments.filter((p) => matchesDueDateFilter(p.due_date, today, filter));
    if (!paymentRows.length) return [];

    const installmentIds = [...new Set(paymentRows.map((p) => p.installment_id))];

    let installments: InstallmentRow[] = [];
    try {
      installments = await this.fetchByIdsInChunks<InstallmentRow>(
        installmentIds,
        200,
        (chunk) =>
          db
            .from('installments')
            .select('id, client_id, loan_id, installment_amount, total_installments, status')
            .in('id', chunk)
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Projetos sem loan_id na tabela installments
      if (/column.*loan_id/i.test(message)) {
        installments = await this.fetchByIdsInChunks<InstallmentRow>(
          installmentIds,
          200,
          (chunk) =>
            db
              .from('installments')
              .select('id, client_id, installment_amount, total_installments, status')
              .in('id', chunk)
        );
      } else {
        throw err;
      }
    }

    const installmentById = new Map(
      installments
        .filter((row) => OPEN_INSTALLMENT_STATUS_SET.has(String(row.status || '').toLowerCase()))
        .map((row) => [row.id, row])
    );
    const clientIds = [
      ...new Set(
        [...installmentById.values()].map((row) => row.client_id).filter(Boolean)
      ),
    ];

    type InstallmentClient = {
      id: string;
      name: string;
      phone: string | null;
      cpf?: string | null;
      address?: string | null;
      endereco?: string | null;
    };
    let clients: InstallmentClient[] = [];
    try {
      clients = await this.fetchByIdsInChunks<InstallmentClient>(clientIds, 200, (chunk) =>
        db.from('clients').select('id, name, phone, cpf, address, endereco').in('id', chunk)
      );
    } catch {
      clients = await this.fetchByIdsInChunks<InstallmentClient>(clientIds, 200, (chunk) =>
        db.from('clients').select('id, name, phone, cpf, address').in('id', chunk)
      );
    }

    const clientById = new Map(clients.map((c) => [c.id, c]));
    const items: CobrancaExportItem[] = [];

    for (const payment of paymentRows) {
      const installment = installmentById.get(payment.installment_id);
      if (!installment) continue;

      const dueDate = calendarDate(payment.due_date);
      const client = clientById.get(installment.client_id);
      const clientName = client?.name?.trim() || 'Cliente';
      const clientPhone = normalizePhone(client?.phone);
      const remaining = Math.max(
        0,
        Number(payment.amount || 0) - Number(payment.paid_amount || 0)
      );
      if (remaining <= 0) continue;

      const storedFine = Number(payment.fine_amount || 0);
      const fine = storedFine > 0 ? storedFine : calculateFine(dueDate, today, new Set());
      const total = remaining + fine;
      const chargeType = getChargeType(dueDate, today, tomorrow);

      const message_text = buildLembreteNovo24hrsMessage({
        clientName,
        companyLabel: brand,
        dueDate,
        capital: remaining,
        interest: 0,
        pixKey: pix.key,
        pixHolder: pix.holder,
      });

      items.push({
        message_text,
        amounts: {
          total,
          capital: remaining,
          juros: 0,
          multa: fine,
        },
        pix: {
          banco: pix.bank,
          titular: pix.holder,
          chave: pix.key,
          tipo: pix.tipo,
        },
        client_name: clientName,
        client_phone: clientPhone,
        client_cpf: client?.cpf || null,
        client_id: installment.client_id,
        address: (client?.address || client?.endereco || '').trim() || null,
        loan_id: installment.loan_id || undefined,
        due_date: dueDate,
        source: 'installment',
        installment: {
          installment_id: installment.id,
          payment_id: payment.id,
          installment_number: payment.installment_number,
          total_installments: installment.total_installments,
          charge_type: chargeType,
          loan_id: installment.loan_id || null,
        },
      });
    }

    return items;
  }

  /**
   * Parcelas semanais (Unaí / empresa5) — vencimentos reais em loan_weekly_installments.
   */
  private async fetchWeeklyInstallmentItems(
    db: SupabaseClient,
    _company: CobrancaCompanyConfig,
    brand: string,
    pix: { bank: string; holder: string; key: string; tipo?: string },
    today: string,
    filter: NormalizedCobrancaFilter
  ): Promise<CobrancaExportItem[]> {
    const tomorrow = tomorrowBrazil();
    let weeks: WeeklyInstallmentRow[] = [];
    try {
      weeks = await this.fetchPaged<WeeklyInstallmentRow>((from, to) => {
        let query = db
          .from('loan_weekly_installments')
          .select('id, loan_id, week_number, due_date, amount, status, paid_at, payment_id')
          .eq('status', 'pending')
          .order('due_date')
          .range(from, to);

        if (filter.date_from && filter.date_to) {
          query = query.gte('due_date', filter.date_from).lte('due_date', filter.date_to);
        } else if (!filter.active && !filter.overdue && filter.due_today) {
          query = query.eq('due_date', today);
        } else if (!filter.active && filter.overdue && !filter.due_today) {
          query = query.lt('due_date', today);
        } else if (filter.active && !filter.overdue && !filter.due_today) {
          query = query.gt('due_date', today);
        } else if (!filter.active && filter.overdue && filter.due_today) {
          query = query.lte('due_date', today);
        } else if (filter.active && !filter.overdue && filter.due_today) {
          query = query.gte('due_date', today);
        }
        return query;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/Could not find the table|schema cache/i.test(message)) return [];
      throw err;
    }

    const pending = weeks.filter((w) => matchesDueDateFilter(w.due_date, today, filter));
    if (!pending.length) return [];

    const loanIds = [...new Set(pending.map((w) => w.loan_id).filter(Boolean))];
    const loans = await this.fetchByIdsInChunks<LoanRow>(loanIds, 200, (chunk) =>
      db
        .from('loans')
        .select(
          'id, client_id, amount, original_amount, interest_rate, due_date, loan_date, status, clients(name, phone, cpf, address)'
        )
        .in('id', chunk)
    );
    const loanById = new Map(loans.map((l) => [l.id, l]));

    const items: CobrancaExportItem[] = [];
    for (const week of pending) {
      const loan = loanById.get(week.loan_id);
      if (!loan) continue;
      // Pai ainda aberto (inclui status installments usado em alguns produtos Unaí)
      const parentStatus = String(loan.status || '').toLowerCase();
      if (
        !OPEN_LOAN_STATUSES.includes(parentStatus as (typeof OPEN_LOAN_STATUSES)[number]) &&
        parentStatus !== 'installments'
      ) {
        continue;
      }

      const dueDate = calendarDate(week.due_date);
      const amount = Math.max(0, Number(week.amount || 0));
      if (amount <= 0) continue;

      const fine = calculateFine(dueDate, today, new Set());
      const total = amount + fine;
      const chargeType = getChargeType(dueDate, today, tomorrow);
      const client = unwrapClient(loan.clients);
      const clientName = client?.name?.trim() || 'Cliente';
      const clientPhone = normalizePhone(client?.phone);

      const message_text = buildLembreteNovo24hrsMessage({
        clientName,
        companyLabel: brand,
        dueDate,
        capital: amount,
        interest: 0,
        pixKey: pix.key,
        pixHolder: pix.holder,
      });

      items.push({
        message_text,
        amounts: { total, capital: amount, juros: 0, multa: fine },
        pix: {
          banco: pix.bank,
          titular: pix.holder,
          chave: pix.key,
          tipo: pix.tipo,
        },
        client_name: clientName,
        client_phone: clientPhone,
        client_cpf: client?.cpf || null,
        client_id: loan.client_id,
        address: clientAddressFromEmbed(client),
        loan_id: loan.id,
        due_date: dueDate,
        loan_date: calendarDate(loan.loan_date) || null,
        source: 'weekly',
        installment: {
          loan_id: loan.id,
          weekly_id: week.id,
          week_number: week.week_number,
          charge_type: chargeType,
        },
      });
    }

    return items;
  }

  async fetchAll(filter?: CobrancaFetchFilter): Promise<CobrancaExportSummary> {
    const companies = await Promise.all(this.companies.map((c) => this.fetchCompany(c, filter)));
    return {
      companies,
      total_items: companies.reduce((sum, c) => sum + c.items.length, 0),
      total_pix_keys: companies.reduce((sum, c) => sum + c.pix_keys.length, 0),
    };
  }

  /** Lista só as chaves PIX ativas de todas as empresas (sem buscar clientes). */
  async listAllPixKeys(): Promise<
    Array<{
      company: string;
      company_label: string;
      brand: string;
      pix_keys: CobrancaPixKey[];
      error?: string;
    }>
  > {
    return Promise.all(
      this.companies.map(async (company) => {
        const brand = this.getDef(company.id)?.brand || company.brand || company.label;
        try {
          const db = this.getClient(company.id);
          const { data: pixRows, error: pixError } = await db
            .from('pix_keys')
            .select('bank_name, pix_key_type, pix_key, account_holder')
            .eq('is_active', true)
            .order('bank_name');

          if (pixError) throw new Error(pixError.message);

          const rows = (pixRows || []) as PixKeyRow[];
          const pix_keys = rows.map((row) => ({
            chave: row.pix_key,
            tipo: row.pix_key_type,
            titular: company.fixedPixHolder || row.account_holder || undefined,
            banco: row.bank_name || undefined,
          }));

          return {
            company: company.id,
            company_label: company.label,
            brand,
            pix_keys,
          };
        } catch (err) {
          return {
            company: company.id,
            company_label: company.label,
            brand,
            pix_keys: [],
            error: err instanceof Error ? err.message : 'Erro ao consultar chaves PIX',
          };
        }
      })
    );
  }

  async fetchOne(
    companyId: CobrancaCompanyId,
    filter?: CobrancaFetchFilter
  ): Promise<CobrancaCompanyExport> {
    const company = this.companies.find((c) => c.id === companyId);
    if (!company) {
      const def = this.getDef(companyId);
      return {
        company: companyId,
        company_label: def?.label || companyId,
        pix_keys: [],
        items: [],
        fetched_at: new Date().toISOString(),
        error: `Empresa ${companyId} não configurada`,
      };
    }
    return this.fetchCompany(company, filter);
  }

  private pickPrimaryLoan(loans: ClientLoanRow[], today: string): ClientLoanRow | null {
    if (!loans.length) return null;
    const overdue = loans.filter((l) => l.status === 'overdue' || l.due_date < today);
    if (overdue.length) {
      return overdue.sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
    }
    return [...loans].sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
  }

  /**
   * Para pós-cobrança: prioriza o loan da sessão; senão o com payment mais recente;
   * senão o com due_date mais à frente (nova data após renovação).
   */
  private pickLoanForPaymentCheck(
    loans: ClientLoanRow[],
    loanId: string | undefined,
    paymentsByLoan: Map<string, PaymentRow[]>
  ): ClientLoanRow | null {
    if (!loans.length) return null;
    if (loanId) {
      const match = loans.find((l) => l.id === loanId);
      if (match) return match;
    }

    let best: ClientLoanRow | null = null;
    let bestPaymentAt = '';
    for (const loan of loans) {
      const payments = paymentsByLoan.get(loan.id) || [];
      const last = [...payments].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (last && last.created_at > bestPaymentAt) {
        bestPaymentAt = last.created_at;
        best = loan;
      }
    }
    if (best) return best;

    return [...loans].sort((a, b) => b.due_date.localeCompare(a.due_date))[0] || null;
  }

  private async buildLookupFromLoan(
    company: CobrancaCompanyConfig,
    client: ClientRow,
    loan: ClientLoanRow,
    payments: PaymentRow[],
    requirePix: boolean
  ): Promise<ClientLookupResult> {
    const db = this.getClient(company.id);
    const def = this.getDef(company.id);
    const today = todayBrazil();
    const tomorrow = tomorrowBrazil();

    const { data: waivers } = await db
      .from('loan_fine_waivers')
      .select('loan_id, waive_date')
      .eq('loan_id', loan.id);

    const { data: pixRows } = await db
      .from('pix_keys')
      .select('bank_name, pix_key_type, pix_key, account_holder')
      .eq('is_active', true)
      .order('bank_name');

    const pix = this.pickPix((pixRows || []) as PixKeyRow[], company);
    if (requirePix && !pix) return { found: false };

    const waivedDates = new Set(
      (waivers || []).map((w: { waive_date: string }) => w.waive_date)
    );
    const capitalBase = getCapitalBase(loan.amount, loan.original_amount);
    const balances = calculateLoanBalances(capitalBase, loan.interest_rate, payments);
    const fine = calculateFine(loan.due_date, today, waivedDates);
    const total = balances.totalSemMulta + fine;
    const isOverdue = loan.status === 'overdue' || loan.due_date < today;
    const lastPaymentAt = payments.length
      ? [...payments].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.created_at ||
        null
      : null;

    return {
      found: true,
      companyId: company.id,
      companyLabel: company.label,
      brand: def?.brand || company.label,
      clientId: client.id,
      clientName: client.name?.trim() || 'Cliente',
      clientCpf: client.cpf || null,
      loanId: loan.id,
      dueDate: loan.due_date,
      status: loan.status,
      isOverdue,
      total,
      capital: balances.capitalRestante,
      interest: balances.aluguelRestante,
      fine,
      minimumPayment: balances.pagamentoMinimo,
      lastPaymentAt,
      chargeType: getChargeType(loan.due_date, today, tomorrow),
      pix: pix || { bank: '', holder: '', key: '', tipo: undefined },
    };
  }

  /**
   * Busca fresca de payments + due_date do cliente (fluxo "Já paguei").
   * Não exige PIX. Prefere loanId da cobrança enviada.
   */
  async lookupForPosPaymentCheck(params: {
    phone?: string;
    cpf?: string;
    preferredCompanyId?: string;
    loanId?: string;
  }): Promise<ClientLookupResult> {
    const cpfDigits = params.cpf ? normalizeCpfDigits(params.cpf) : '';
    const phone = params.phone ? normalizePhone(params.phone) : '';
    if ((!cpfDigits || cpfDigits.length !== 11) && (!phone || phone.length < 10)) {
      return { found: false };
    }

    const ordered = [...this.companies].sort((a, b) => {
      if (params.preferredCompanyId && a.id === params.preferredCompanyId) return -1;
      if (params.preferredCompanyId && b.id === params.preferredCompanyId) return 1;
      return 0;
    });

    for (const company of ordered) {
      try {
        const db = this.getClient(company.id);

        const { data: clients, error: clientsError } = await db
          .from('clients')
          .select('id, name, phone, cpf')
          .limit(1000);

        if (clientsError || !clients?.length) continue;

        let client: ClientRow | undefined;
        if (cpfDigits.length === 11) {
          client = (clients as ClientRow[]).find((row) => cpfMatches(row.cpf, cpfDigits));
        }
        if (!client && phone) {
          client = (clients as ClientRow[]).find((row) => phoneMatchesClient(row.phone, phone));
        }
        if (!client) continue;

        // Inclui paid/finalized para achar payment recente + due_date do loan (ou sucessor aberto)
        const { data: loans, error: loansError } = await db
          .from('loans')
          .select('id, client_id, amount, original_amount, interest_rate, due_date, status')
          .eq('client_id', client.id)
          .order('due_date', { ascending: false });

        if (loansError || !loans?.length) continue;

        const allLoans = loans as ClientLoanRow[];
        const openLoans = allLoans.filter((l) =>
          (OPEN_LOAN_STATUSES as readonly string[]).includes(l.status)
        );

        const loanIds = allLoans.map((l) => l.id);
        const { data: paymentRows } = await db
          .from('payments')
          .select('loan_id, amount, payment_type, created_at')
          .in('loan_id', loanIds)
          .order('created_at', { ascending: false });

        const paymentsByLoan = new Map<string, PaymentRow[]>();
        for (const p of (paymentRows || []) as PaymentRow[]) {
          const list = paymentsByLoan.get(p.loan_id) || [];
          list.push(p);
          paymentsByLoan.set(p.loan_id, list);
        }

        // Preferência: loan da cobrança → loan com payment mais recente → aberto com due mais à frente
        let selected =
          this.pickLoanForPaymentCheck(allLoans, params.loanId, paymentsByLoan) ||
          this.pickLoanForPaymentCheck(openLoans, params.loanId, paymentsByLoan);

        // Se o loan cobrado ficou pago e existe outro aberto, usar o aberto (nova data)
        if (
          selected &&
          !openLoans.some((l) => l.id === selected!.id) &&
          openLoans.length > 0
        ) {
          const openWithDate = [...openLoans].sort((a, b) =>
            b.due_date.localeCompare(a.due_date)
          )[0];
          selected = openWithDate;
        }

        if (!selected) continue;

        // Re-fetch do loan escolhido para due_date sempre atualizado
        const { data: freshLoan } = await db
          .from('loans')
          .select('id, client_id, amount, original_amount, interest_rate, due_date, status')
          .eq('id', selected.id)
          .maybeSingle();

        const loan = (freshLoan as ClientLoanRow | null) || selected;

        const { data: freshPayments } = await db
          .from('payments')
          .select('loan_id, amount, payment_type, created_at')
          .eq('loan_id', loan.id)
          .order('created_at', { ascending: true });

        const result = await this.buildLookupFromLoan(
          company,
          client,
          loan,
          (freshPayments || []) as PaymentRow[],
          false
        );
        if (result.found) return result;
      } catch {
        continue;
      }
    }

    return { found: false };
  }

  /**
   * Lista contratos abertos do cliente para o cliente escolher no pós-cobrança.
   */
  async listOpenLoansForPosCheck(params: {
    phone?: string;
    cpf?: string;
    preferredCompanyId?: string;
  }): Promise<PosOpenLoansResult> {
    const cpfDigits = params.cpf ? normalizeCpfDigits(params.cpf) : '';
    const phone = params.phone ? normalizePhone(params.phone) : '';
    if ((!cpfDigits || cpfDigits.length !== 11) && (!phone || phone.length < 10)) {
      return { found: false };
    }

    const ordered = [...this.companies].sort((a, b) => {
      if (params.preferredCompanyId && a.id === params.preferredCompanyId) return -1;
      if (params.preferredCompanyId && b.id === params.preferredCompanyId) return 1;
      return 0;
    });

    const today = todayBrazil();

    for (const company of ordered) {
      try {
        const db = this.getClient(company.id);
        const def = this.getDef(company.id);

        const { data: clients, error: clientsError } = await db
          .from('clients')
          .select('id, name, phone, cpf')
          .limit(1000);

        if (clientsError || !clients?.length) continue;

        let client: ClientRow | undefined;
        if (cpfDigits.length === 11) {
          client = (clients as ClientRow[]).find((row) => cpfMatches(row.cpf, cpfDigits));
        }
        if (!client && phone) {
          client = (clients as ClientRow[]).find((row) => phoneMatchesClient(row.phone, phone));
        }
        if (!client) continue;

        const { data: loans, error: loansError } = await db
          .from('loans')
          .select('id, client_id, amount, original_amount, interest_rate, due_date, status')
          .eq('client_id', client.id)
          .in('status', [...OPEN_LOAN_STATUSES])
          .order('due_date', { ascending: true });

        if (loansError || !loans?.length) continue;

        const openLoans = loans as ClientLoanRow[];
        const loanIds = openLoans.map((l) => l.id);

        const { data: paymentRows } = await db
          .from('payments')
          .select('loan_id, amount, payment_type, created_at')
          .in('loan_id', loanIds)
          .order('created_at', { ascending: true });

        const { data: waiverRows } = await db
          .from('loan_fine_waivers')
          .select('loan_id, waive_date')
          .in('loan_id', loanIds);

        const paymentsByLoan = new Map<string, PaymentRow[]>();
        for (const p of (paymentRows || []) as PaymentRow[]) {
          const list = paymentsByLoan.get(p.loan_id) || [];
          list.push(p);
          paymentsByLoan.set(p.loan_id, list);
        }

        const waiversByLoan = new Map<string, Set<string>>();
        for (const w of (waiverRows || []) as { loan_id: string; waive_date: string }[]) {
          const set = waiversByLoan.get(w.loan_id) || new Set<string>();
          set.add(w.waive_date);
          waiversByLoan.set(w.loan_id, set);
        }

        const items: PosLoanChoiceItem[] = openLoans.map((loan) => {
          const payments = paymentsByLoan.get(loan.id) || [];
          const capitalBase = getCapitalBase(loan.amount, loan.original_amount);
          const balances = calculateLoanBalances(capitalBase, loan.interest_rate, payments);
          const fine = calculateFine(loan.due_date, today, waiversByLoan.get(loan.id) || new Set());
          return {
            loanId: loan.id,
            idPreview: String(loan.id).replace(/-/g, '').slice(0, 5).toUpperCase(),
            dueDate: loan.due_date,
            total: balances.totalSemMulta + fine,
            capital: balances.capitalRestante,
            interest: balances.aluguelRestante,
            status: loan.status,
          };
        });

        return {
          found: true,
          companyId: company.id,
          companyLabel: company.label,
          brand: def?.brand || company.label,
          clientId: client.id,
          clientName: client.name?.trim() || 'Cliente',
          clientCpf: client.cpf || null,
          loans: items,
        };
      } catch {
        continue;
      }
    }

    return { found: false };
  }

  async lookupClientByCpf(cpf: string, phone?: string): Promise<ClientLookupResult> {
    const cpfDigits = normalizeCpfDigits(cpf);
    if (cpfDigits.length !== 11 || /^(\d)\1{10}$/.test(cpfDigits)) {
      return { found: false };
    }

    const today = todayBrazil();
    const tomorrow = tomorrowBrazil();

    for (const company of this.companies) {
      try {
        const db = this.getClient(company.id);
        const def = this.getDef(company.id);

        const { data: clients, error: clientsError } = await db
          .from('clients')
          .select('id, name, phone, cpf')
          .not('cpf', 'is', null)
          .limit(500);

        if (clientsError) continue;

        let client = (clients as ClientRow[] | null)?.find((row) => cpfMatches(row.cpf, cpfDigits));
        if (!client && phone) {
          client = (clients as ClientRow[] | null)?.find((row) => phoneMatchesClient(row.phone, phone));
        }
        if (!client) continue;

        const { data: loans, error: loansError } = await db
          .from('loans')
          .select('id, client_id, amount, original_amount, interest_rate, due_date, status')
          .eq('client_id', client.id)
          .in('status', [...OPEN_LOAN_STATUSES])
          .order('due_date');

        if (loansError || !loans?.length) continue;

        const primaryLoan = this.pickPrimaryLoan(loans as ClientLoanRow[], today);
        if (!primaryLoan) continue;

        const { data: payments } = await db
          .from('payments')
          .select('loan_id, amount, payment_type, created_at')
          .eq('loan_id', primaryLoan.id)
          .order('created_at');

        const { data: waivers } = await db
          .from('loan_fine_waivers')
          .select('loan_id, waive_date')
          .eq('loan_id', primaryLoan.id);

        const { data: pixRows } = await db
          .from('pix_keys')
          .select('bank_name, pix_key_type, pix_key, account_holder')
          .eq('is_active', true)
          .order('bank_name');

        const pix = this.pickPix((pixRows || []) as PixKeyRow[], company);
        if (!pix) continue;

        const waivedDates = new Set(
          (waivers || []).map((w: { waive_date: string }) => w.waive_date)
        );
        const capitalBase = getCapitalBase(primaryLoan.amount, primaryLoan.original_amount);
        const balances = calculateLoanBalances(
          capitalBase,
          primaryLoan.interest_rate,
          (payments || []) as PaymentRow[]
        );
        const fine = calculateFine(primaryLoan.due_date, today, waivedDates);
        const total = balances.totalSemMulta + fine;
        const isOverdue = primaryLoan.status === 'overdue' || primaryLoan.due_date < today;

        return {
          found: true,
          companyId: company.id,
          companyLabel: company.label,
          brand: def?.brand || company.label,
          clientId: client.id,
          clientName: client.name?.trim() || 'Cliente',
          clientCpf: client.cpf || null,
          loanId: primaryLoan.id,
          dueDate: primaryLoan.due_date,
          status: primaryLoan.status,
          isOverdue,
          total,
          capital: balances.capitalRestante,
          interest: balances.aluguelRestante,
          fine,
          minimumPayment: balances.pagamentoMinimo,
          lastPaymentAt: (payments || []).length
            ? [...(payments as PaymentRow[])].sort((a, b) =>
                b.created_at.localeCompare(a.created_at)
              )[0]?.created_at || null
            : null,
          chargeType: getChargeType(primaryLoan.due_date, today, tomorrow),
          pix,
        };
      } catch {
        continue;
      }
    }

    return { found: false };
  }

  /**
   * Busca cliente ativo pelo telefone em todas as empresas (preferindo companyId se informado).
   */
  async lookupClientByPhone(
    phone: string,
    preferredCompanyId?: string
  ): Promise<ClientLookupResult> {
    const normalized = normalizePhone(phone);
    if (!normalized || normalized.length < 10) return { found: false };

    const ordered = [...this.companies].sort((a, b) => {
      if (preferredCompanyId && a.id === preferredCompanyId) return -1;
      if (preferredCompanyId && b.id === preferredCompanyId) return 1;
      return 0;
    });

    const today = todayBrazil();
    const tomorrow = tomorrowBrazil();

    for (const company of ordered) {
      try {
        const db = this.getClient(company.id);
        const def = this.getDef(company.id);

        const { data: clients, error: clientsError } = await db
          .from('clients')
          .select('id, name, phone, cpf')
          .not('phone', 'is', null)
          .limit(800);

        if (clientsError) continue;

        const client = (clients as ClientRow[] | null)?.find((row) =>
          phoneMatchesClient(row.phone, normalized)
        );
        if (!client) continue;

        const { data: loans, error: loansError } = await db
          .from('loans')
          .select('id, client_id, amount, original_amount, interest_rate, due_date, status')
          .eq('client_id', client.id)
          .in('status', [...OPEN_LOAN_STATUSES])
          .order('due_date');

        if (loansError || !loans?.length) continue;

        const primaryLoan = this.pickPrimaryLoan(loans as ClientLoanRow[], today);
        if (!primaryLoan) continue;

        const { data: payments } = await db
          .from('payments')
          .select('loan_id, amount, payment_type, created_at')
          .eq('loan_id', primaryLoan.id)
          .order('created_at');

        const { data: waivers } = await db
          .from('loan_fine_waivers')
          .select('loan_id, waive_date')
          .eq('loan_id', primaryLoan.id);

        const { data: pixRows } = await db
          .from('pix_keys')
          .select('bank_name, pix_key_type, pix_key, account_holder')
          .eq('is_active', true)
          .order('bank_name');

        const pix = this.pickPix((pixRows || []) as PixKeyRow[], company);
        if (!pix) continue;

        const waivedDates = new Set(
          (waivers || []).map((w: { waive_date: string }) => w.waive_date)
        );
        const capitalBase = getCapitalBase(primaryLoan.amount, primaryLoan.original_amount);
        const balances = calculateLoanBalances(
          capitalBase,
          primaryLoan.interest_rate,
          (payments || []) as PaymentRow[]
        );
        const fine = calculateFine(primaryLoan.due_date, today, waivedDates);
        const total = balances.totalSemMulta + fine;
        const isOverdue = primaryLoan.status === 'overdue' || primaryLoan.due_date < today;

        return {
          found: true,
          companyId: company.id,
          companyLabel: company.label,
          brand: def?.brand || company.label,
          clientId: client.id,
          clientName: client.name?.trim() || 'Cliente',
          clientCpf: client.cpf || null,
          loanId: primaryLoan.id,
          dueDate: primaryLoan.due_date,
          status: primaryLoan.status,
          isOverdue,
          total,
          capital: balances.capitalRestante,
          interest: balances.aluguelRestante,
          fine,
          minimumPayment: balances.pagamentoMinimo,
          lastPaymentAt: (payments || []).length
            ? [...(payments as PaymentRow[])].sort((a, b) =>
                b.created_at.localeCompare(a.created_at)
              )[0]?.created_at || null
            : null,
          chargeType: getChargeType(primaryLoan.due_date, today, tomorrow),
          pix,
        };
      } catch {
        continue;
      }
    }

    return { found: false };
  }

  /**
   * Relatório completo para o assistente WhatsApp: busca por CPF e/ou nome
   * em todas as empresas, com empréstimos e pagamentos recentes.
   */
  async queryClientInfoReport(params: {
    cpf?: string;
    name?: string;
    loanLimit?: number;
    paymentLimit?: number;
  }): Promise<InfoClientMatch[]> {
    const cpfDigits = params.cpf ? normalizeCpfDigits(params.cpf) : '';
    const hasCpf = cpfDigits.length === 11 && !/^(\d)\1{10}$/.test(cpfDigits);
    const nameQuery = (params.name || '').trim();
    if (!hasCpf && nameQuery.length < 2) return [];

    const loanLimit = params.loanLimit ?? 8;
    const paymentLimit = params.paymentLimit ?? 15;
    const today = todayBrazil();
    const matches: InfoClientMatch[] = [];

    for (const company of this.companies) {
      try {
        const db = this.getClient(company.id);
        const def = this.getDef(company.id);

        let clients: ClientRow[] = [];
        // Preferir select amplo (endereço); se a tabela não tiver colunas extras, cai no básico
        const fullSelect = await db.from('clients').select('*').limit(1200);
        if (!fullSelect.error && fullSelect.data) {
          clients = fullSelect.data as ClientRow[];
        } else {
          const basic = await db.from('clients').select('id, name, phone, cpf').limit(1200);
          if (basic.error || !basic.data) continue;
          clients = basic.data as ClientRow[];
        }

        const foundClients = clients.filter((row) => {
          if (hasCpf && cpfMatches(row.cpf, cpfDigits)) return true;
          if (nameQuery && nameMatchesClient(row.name, nameQuery)) return true;
          return false;
        });

        for (const client of foundClients) {
          const { data: loans } = await db
            .from('loans')
            .select('id, client_id, amount, original_amount, interest_rate, due_date, status')
            .eq('client_id', client.id)
            .order('due_date', { ascending: false })
            .limit(loanLimit);

          const loanRows = (loans || []) as ClientLoanRow[];
          const loanSummaries: InfoLoanSummary[] = [];
          const paymentSummaries: InfoPaymentSummary[] = [];

          for (const loan of loanRows) {
            const { data: payments } = await db
              .from('payments')
              .select('loan_id, amount, payment_type, created_at')
              .eq('loan_id', loan.id)
              .order('created_at', { ascending: false });

            const paymentRows = (payments || []) as PaymentRow[];
            for (const p of paymentRows.slice(0, paymentLimit)) {
              paymentSummaries.push({
                loanId: loan.id,
                amount: Number(p.amount) || 0,
                paymentType: p.payment_type,
                createdAt: p.created_at,
              });
            }

            const { data: waivers } = await db
              .from('loan_fine_waivers')
              .select('loan_id, waive_date')
              .eq('loan_id', loan.id);

            const waivedDates = new Set(
              (waivers || []).map((w: { waive_date: string }) => w.waive_date)
            );
            const capitalBase = getCapitalBase(loan.amount, loan.original_amount);
            const balances = calculateLoanBalances(capitalBase, loan.interest_rate, paymentRows);
            const fine = calculateFine(loan.due_date, today, waivedDates);
            const isOpen = (OPEN_LOAN_STATUSES as readonly string[]).includes(loan.status);

            loanSummaries.push({
              loanId: loan.id,
              status: loan.status,
              dueDate: loan.due_date,
              amount: Number(loan.amount) || 0,
              originalAmount: loan.original_amount,
              interestRate: Number(loan.interest_rate) || 0,
              totalDue: balances.totalSemMulta + fine,
              capital: balances.capitalRestante,
              interest: balances.aluguelRestante,
              fine,
              isOpen,
            });
          }

          paymentSummaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

          matches.push({
            companyId: company.id,
            companyLabel: company.label,
            brand: def?.brand || company.label,
            clientId: client.id,
            clientName: client.name?.trim() || 'Cliente',
            clientCpf: client.cpf || null,
            phone: client.phone || null,
            address: formatClientAddress(client),
            loans: loanSummaries,
            payments: paymentSummaries.slice(0, paymentLimit),
          });
        }
      } catch {
        continue;
      }
    }

    // Prioriza match exato de CPF, depois nome mais curto (mais específico)
    matches.sort((a, b) => {
      if (hasCpf) {
        const aCpf = a.clientCpf && cpfMatches(a.clientCpf, cpfDigits) ? 0 : 1;
        const bCpf = b.clientCpf && cpfMatches(b.clientCpf, cpfDigits) ? 0 : 1;
        if (aCpf !== bCpf) return aCpf - bCpf;
      }
      return a.clientName.length - b.clientName.length;
    });

    return matches;
  }

  /**
   * Enriquece itens com cadastro completo (endereço/cidade/redes) + pagamentos.
   * Busca clients por: client_id do item → loan_id → telefone → CPF.
   */
  async enrichForSetor(
    companyId: CobrancaCompanyId,
    items: CobrancaExportItem[],
    paymentLimit = 8
  ): Promise<
    Array<
      CobrancaExportItem & {
        address: string | null;
        city: string | null;
        city_raw: string | null;
        instagram: string | null;
        facebook: string | null;
        payments: Array<{
          type: string | null;
          amount: number;
          created_at: string;
          is_renewal: boolean;
          is_capital: boolean;
          is_fine: boolean;
        }>;
      }
    >
  > {
    type PaymentSummary = {
      type: string | null;
      amount: number;
      created_at: string;
      is_renewal: boolean;
      is_capital: boolean;
      is_fine: boolean;
    };

    const withDefaults = (item: CobrancaExportItem, payments: PaymentSummary[] = []) => {
      const rawAddress = (item.address || '').trim() || null;
      const { city, city_raw } = resolveClientCity(companyId, {
        address: rawAddress,
        formattedAddress: rawAddress,
      });
      return {
        ...item,
        address: rawAddress,
        city,
        city_raw,
        instagram: null as string | null,
        facebook: null as string | null,
        payments,
      };
    };

    if (!items.length) return [];

    const db = this.getClient(companyId);
    const loanIds = [...new Set(items.map((i) => i.loan_id).filter(Boolean))] as string[];

    // 1) loan → client_id
    const clientIdByLoan = new Map<string, string>();
    if (loanIds.length) {
      try {
        const loanRows = await this.fetchByIdsInChunks<{ id: string; client_id: string }>(
          loanIds,
          150,
          (chunk) => db.from('loans').select('id, client_id').in('id', chunk)
        );
        for (const r of loanRows) clientIdByLoan.set(r.id, r.client_id);
      } catch (err) {
        console.warn(
          `[Cobrança] enrichForSetor loans ${companyId}:`,
          err instanceof Error ? err.message : err
        );
      }
    }

    const clientIds = new Set<string>();
    for (const item of items) {
      if (item.client_id) clientIds.add(item.client_id);
      if (item.loan_id) {
        const cid = clientIdByLoan.get(item.loan_id);
        if (cid) clientIds.add(cid);
      }
    }

    type FullClient = ClientRow & {
      instagram?: string | null;
      facebook?: string | null;
      [key: string]: unknown;
    };

    const fetchClientsByIds = async (ids: string[]): Promise<FullClient[]> => {
      if (!ids.length) return [];
      try {
        return await this.fetchByIdsInChunks<FullClient>(ids, 150, (chunk) =>
          db.from('clients').select('*').in('id', chunk)
        );
      } catch {
        try {
          return await this.fetchByIdsInChunks<FullClient>(ids, 150, (chunk) =>
            db
              .from('clients')
              .select('id, name, phone, cpf, address, endereco, city, cidade, instagram, facebook')
              .in('id', chunk)
          );
        } catch {
          try {
            return await this.fetchByIdsInChunks<FullClient>(ids, 150, (chunk) =>
              db.from('clients').select('id, name, phone, cpf, address').in('id', chunk)
            );
          } catch (err) {
            console.warn(
              `[Cobrança] enrichForSetor clients ${companyId}:`,
              err instanceof Error ? err.message : err
            );
            return [];
          }
        }
      }
    };

    let clients = await fetchClientsByIds([...clientIds]);
    const clientById = new Map(clients.map((c) => [c.id, c]));
    const clientByPhone = new Map<string, FullClient>();
    const clientByCpf = new Map<string, FullClient>();

    const indexClient = (c: FullClient) => {
      clientById.set(c.id, c);
      const phone = normalizePhone(c.phone);
      if (phone) clientByPhone.set(phone, c);
      const cpf = normalizeCpfDigits(c.cpf || '');
      if (cpf.length === 11) clientByCpf.set(cpf, c);
    };
    for (const c of clients) indexClient(c);

    // 2) Fallback: busca por telefone/CPF dos itens ainda sem cliente
    const missingPhones: string[] = [];
    const missingCpfs: string[] = [];
    for (const item of items) {
      const cid =
        item.client_id ||
        (item.loan_id ? clientIdByLoan.get(item.loan_id) : undefined);
      if (cid && clientById.has(cid)) continue;
      const phone = normalizePhone(item.client_phone);
      if (phone && !clientByPhone.has(phone)) missingPhones.push(phone);
      const cpf = normalizeCpfDigits(item.client_cpf || '');
      if (cpf.length === 11 && !clientByCpf.has(cpf)) missingCpfs.push(cpf);
    }

    // PostgREST não filtra bem por telefone normalizado — carrega lote amplo se necessário
    if (missingPhones.length || missingCpfs.length) {
      try {
        const { data: extra, error } = await db.from('clients').select('*').limit(2500);
        if (!error && extra?.length) {
          for (const row of extra as FullClient[]) {
            const phone = normalizePhone(row.phone);
            const cpf = normalizeCpfDigits(row.cpf || '');
            const neededPhone = phone && missingPhones.some((p) => p === phone || phone.endsWith(p.slice(-11)) || p.endsWith(phone.slice(-11)));
            const neededCpf = cpf.length === 11 && missingCpfs.includes(cpf);
            if (neededPhone || neededCpf || clientById.has(row.id)) indexClient(row);
          }
        }
      } catch (err) {
        console.warn(
          `[Cobrança] enrichForSetor phone/cpf scan ${companyId}:`,
          err instanceof Error ? err.message : err
        );
      }
    }

    let payments: PaymentRow[] = [];
    if (loanIds.length) {
      try {
        payments = await this.fetchByIdsInChunks<PaymentRow>(loanIds, 200, (chunk) =>
          db
            .from('payments')
            .select('loan_id, amount, payment_type, created_at')
            .in('loan_id', chunk)
            .order('created_at', { ascending: false })
        );
      } catch (err) {
        console.warn(
          `[Cobrança] enrichForSetor payments ${companyId}:`,
          err instanceof Error ? err.message : err
        );
      }
    }

    const paymentsByLoan = new Map<string, PaymentRow[]>();
    for (const p of payments || []) {
      const list = paymentsByLoan.get(p.loan_id) || [];
      list.push(p);
      paymentsByLoan.set(p.loan_id, list);
    }

    const resolveClient = (item: CobrancaExportItem): FullClient | undefined => {
      if (item.client_id && clientById.has(item.client_id)) return clientById.get(item.client_id);
      if (item.loan_id) {
        const cid = clientIdByLoan.get(item.loan_id);
        if (cid && clientById.has(cid)) return clientById.get(cid);
      }
      const phone = normalizePhone(item.client_phone);
      if (phone) {
        if (clientByPhone.has(phone)) return clientByPhone.get(phone);
        for (const [p, c] of clientByPhone) {
          if (p.endsWith(phone.slice(-11)) || phone.endsWith(p.slice(-11))) return c;
        }
      }
      const cpf = normalizeCpfDigits(item.client_cpf || '');
      if (cpf.length === 11 && clientByCpf.has(cpf)) return clientByCpf.get(cpf);
      return undefined;
    };

    return items.map((item) => {
      const loanPayments = item.loan_id ? paymentsByLoan.get(item.loan_id) || [] : [];
      const paymentsSummary: PaymentSummary[] = loanPayments.slice(0, paymentLimit).map((p) => {
        const type = (p.payment_type || '').toLowerCase();
        return {
          type: p.payment_type,
          amount: Number(p.amount) || 0,
          created_at: p.created_at,
          is_renewal: type.includes('renewal') || type.includes('renov'),
          is_capital:
            type.includes('capital') || type === 'principal' || type.includes('pagamento_capital'),
          is_fine: type.includes('fine') || type.includes('multa'),
        };
      });

      const client = resolveClient(item);
      if (!client) return withDefaults(item, paymentsSummary);

      const formatted = formatClientAddress(client);
      const rawAddress =
        (client.address || client.endereco || '').trim() ||
        formatted ||
        (item.address || '').trim() ||
        null;

      const { city, city_raw } = resolveClientCity(companyId, {
        city: client.city,
        cidade: client.cidade,
        address: client.address,
        endereco: client.endereco,
        street: client.street,
        formattedAddress: rawAddress,
      });

      return {
        ...item,
        client_id: client.id,
        address: rawAddress,
        city_raw,
        city,
        instagram: (client.instagram as string | null | undefined) || null,
        facebook: (client.facebook as string | null | undefined) || null,
        payments: paymentsSummary,
      };
    });
  }
}

export function loadCobrancaCompanyConfigs(): CobrancaCompanyConfig[] {
  const envMap: Array<{ id: CobrancaCompanyId; urlKey: string; anonKey: string }> = [
    { id: 'empresa1', urlKey: 'COBRANCA_EMPRESA1_SUPABASE_URL', anonKey: 'COBRANCA_EMPRESA1_SUPABASE_ANON_KEY' },
    { id: 'empresa2', urlKey: 'COBRANCA_EMPRESA2_SUPABASE_URL', anonKey: 'COBRANCA_EMPRESA2_SUPABASE_ANON_KEY' },
    { id: 'empresa3', urlKey: 'COBRANCA_EMPRESA3_SUPABASE_URL', anonKey: 'COBRANCA_EMPRESA3_SUPABASE_ANON_KEY' },
    { id: 'empresa4', urlKey: 'COBRANCA_EMPRESA4_SUPABASE_URL', anonKey: 'COBRANCA_EMPRESA4_SUPABASE_ANON_KEY' },
    { id: 'empresa5', urlKey: 'COBRANCA_EMPRESA5_SUPABASE_URL', anonKey: 'COBRANCA_EMPRESA5_SUPABASE_ANON_KEY' },
    { id: 'empresa6', urlKey: 'COBRANCA_EMPRESA6_SUPABASE_URL', anonKey: 'COBRANCA_EMPRESA6_SUPABASE_ANON_KEY' },
  ];

  const viteFallback: Record<CobrancaCompanyId, { url: string; key: string }> = {
    empresa1: { url: 'VITE_SUPABASE_URL_EMPRESA1', key: 'VITE_SUPABASE_ANON_KEY_EMPRESA1' },
    empresa2: { url: 'VITE_SUPABASE_URL_EMPRESA2', key: 'VITE_SUPABASE_ANON_KEY_EMPRESA2' },
    empresa3: { url: 'VITE_SUPABASE_URL_EMPRESA3', key: 'VITE_SUPABASE_ANON_KEY_EMPRESA3' },
    empresa4: { url: 'VITE_SUPABASE_URL_EMPRESA4', key: 'VITE_SUPABASE_ANON_KEY_EMPRESA4' },
    empresa5: { url: 'VITE_SUPABASE_URL_EMPRESA5', key: 'VITE_SUPABASE_ANON_KEY_EMPRESA5' },
    empresa6: { url: 'VITE_SUPABASE_URL_EMPRESA6', key: 'VITE_SUPABASE_ANON_KEY_EMPRESA6' },
  };

  const configs: CobrancaCompanyConfig[] = [];

  for (const def of COBRANCA_COMPANY_DEFS) {
    const map = envMap.find((e) => e.id === def.id)!;
    const fallback = viteFallback[def.id];
    const supabaseUrl = process.env[map.urlKey] || process.env[fallback.url] || '';
    const supabaseAnonKey = process.env[map.anonKey] || process.env[fallback.key] || '';

    if (!supabaseUrl || !supabaseAnonKey) continue;

    configs.push({
      id: def.id,
      label: def.label,
      brand: def.brand,
      fixedPixHolder: 'fixedPixHolder' in def ? def.fixedPixHolder : undefined,
      supabaseUrl,
      supabaseAnonKey,
    });
  }

  return configs;
}

let supabaseService: CobrancaSupabaseService | null = null;

export function getCobrancaSupabaseService(): CobrancaSupabaseService | null {
  if (supabaseService) return supabaseService;
  const companies = loadCobrancaCompanyConfigs();
  if (!companies.length) return null;
  supabaseService = new CobrancaSupabaseService(companies);
  return supabaseService;
}
