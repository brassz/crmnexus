import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
  ScanText,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';

export type CreditRecommendation = 'libera' | 'nao_libera' | 'inconclusive';
export type Predictability = 'ALTA' | 'MEDIA' | 'BAIXA';
export type FinancialGrade = 'A' | 'B' | 'C' | 'D' | 'E';

interface IndicatorFlag {
  found: boolean;
  total: number;
  count: number;
  details: string[];
  note?: string;
}

interface StatementTx {
  date: string | null;
  description: string;
  counterparty: string | null;
  amount: number;
  kind: 'entrada' | 'saida';
  category: string;
  balance_after: number | null;
}

interface FinancialReport {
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
  payslip: {
    employer: string | null;
    gross: number | null;
    net: number | null;
    base_salary: number | null;
    loans: Array<{ label: string; amount: number }>;
    has_loan: boolean;
    reference: string | null;
  } | null;
  employment: {
    employer: string | null;
    since: string | null;
    salary: number | null;
    active: boolean | null;
  } | null;

  parse_quality: 'alta' | 'media' | 'baixa';
  warnings: string[];
}

export interface CreditAnalysisData {
  report: FinancialReport;
  recommendation: CreditRecommendation;
  executive_reading: string;
  conclusion: string;
  methodology: string;
  disclaimer: string;
  documents_analyzed: Array<{
    id: string;
    name: string;
    kind: string;
    file_type: string | null;
    source: 'documentacao' | 'conversa';
    extraction: string;
    chars: number;
    pages: number;
    ocr_used: boolean;
    error?: string;
    duplicate_of?: string;
  }>;
  documents_missing: string[];
  narrative_source: 'deterministica' | 'ollama';
  model: string | null;
  messages_used: number;
  ocr_tooling: Record<string, boolean>;
}

interface CreditAnalysisDialogProps {
  open: boolean;
  loading: boolean;
  analysis: CreditAnalysisData | null;
  contactLabel?: string;
  onClose: () => void;
  onApprove: () => void;
  onReject: () => void;
  approvePending?: boolean;
  rejectPending?: boolean;
}

const brl = (value: number | null | undefined) =>
  typeof value === 'number'
    ? value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : '—';

const pct = (value: number) => `${value.toFixed(2).replace('.', ',')}%`;

const GRADE_STYLE: Record<FinancialGrade, string> = {
  A: 'bg-emerald-600 text-white',
  B: 'bg-lime-600 text-white',
  C: 'bg-amber-500 text-white',
  D: 'bg-orange-600 text-white',
  E: 'bg-red-700 text-white',
};

const KIND_LABEL: Record<string, string> = {
  extrato: 'Extrato bancário',
  holerite: 'Holerite',
  ctps: 'Vínculo / CTPS',
  identidade: 'Identidade',
  residencia: 'Residência',
  fatura: 'Fatura de consumo',
  outro: 'Outro',
};

const EXTRACTION_LABEL: Record<string, string> = {
  'pdf-text': 'texto do PDF',
  'pdf-ocr': 'OCR do PDF',
  'image-ocr': 'OCR da imagem',
  plain: 'texto puro',
  none: 'não extraído',
};

function Metric({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'positive' | 'negative' | 'neutral';
}) {
  return (
    <div className="rounded-lg border border-black/5 bg-black/[0.02] p-3 dark:border-white/10 dark:bg-white/5">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div
        className={cn(
          'mt-1 text-base font-semibold tabular-nums',
          tone === 'positive' && 'text-emerald-600',
          tone === 'negative' && 'text-red-600'
        )}
      >
        {value}
      </div>
      {hint ? <div className="mt-0.5 text-[11px] text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

function SummaryRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <tr className="border-b border-black/5 last:border-0 dark:border-white/10">
      <th className="w-[42%] py-1.5 pr-3 text-left align-top text-xs font-medium text-muted-foreground">
        {label}
      </th>
      <td className="py-1.5 text-left align-top text-xs font-medium tabular-nums">{children}</td>
    </tr>
  );
}

function flagText(flag: IndicatorFlag, options?: { approx?: boolean; plain?: boolean }): string {
  if (!flag.found) return options?.plain ? 'NÃO identificado' : 'NÃO - R$ 0,00';
  const amount = `${options?.approx ? 'aprox. ' : ''}${brl(flag.total)}`;
  return `SIM - ${amount}${flag.note ? `, ${flag.note.replace(/\.$/, '')}` : ''}`;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h4>
      {children}
    </section>
  );
}

export function CreditAnalysisDialog({
  open,
  loading,
  analysis,
  contactLabel,
  onClose,
  onApprove,
  onReject,
  approvePending,
  rejectPending,
}: CreditAnalysisDialogProps) {
  if (!open) return null;

  const report = analysis?.report;
  const rec = analysis?.recommendation;
  const badge =
    rec === 'libera'
      ? {
          label: 'SUGESTÃO: LIBERA',
          className: 'bg-emerald-100 text-emerald-800 border-emerald-300',
          Icon: CheckCircle2,
        }
      : rec === 'nao_libera'
        ? {
            label: 'SUGESTÃO: NÃO LIBERA',
            className: 'bg-red-100 text-red-800 border-red-300',
            Icon: XCircle,
          }
        : {
            label: 'SUGESTÃO: ANÁLISE HUMANA',
            className: 'bg-amber-100 text-amber-900 border-amber-300',
            Icon: AlertTriangle,
          };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-xl bg-white shadow-xl dark:bg-[#1f2c34]">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-black/5 bg-white/95 px-5 py-4 backdrop-blur dark:border-white/10 dark:bg-[#1f2c34]/95">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-[#111b21] dark:text-[#e9edef]">
              <Sparkles className="h-5 w-5 text-[#00a884]" />
              Análise financeira documental
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Relatório informativo · uso interno{contactLabel ? ` · ${contactLabel}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 px-5 py-4">
          {loading && (
            <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-[#00a884]" />
              <p className="text-sm text-muted-foreground">
                Lendo documentos, aplicando OCR e reconciliando o extrato…
                <br />
                Documentos digitalizados podem levar alguns minutos.
              </p>
            </div>
          )}

          {!loading && analysis && report && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div
                  className={cn(
                    'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold',
                    badge.className
                  )}
                >
                  <badge.Icon className="h-4 w-4" />
                  {badge.label}
                </div>
                <div
                  className={cn(
                    'inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold',
                    GRADE_STYLE[report.grade]
                  )}
                >
                  CLASSIFICAÇÃO {report.grade}
                </div>
                {!report.reconciliation.ok && report.has_statement ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Extrato não reconciliado
                  </span>
                ) : null}
              </div>

              {!report.has_statement && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="font-medium">Nenhum lançamento bancário foi reconhecido.</p>
                  <p className="mt-1 text-xs">
                    Sem extrato legível não há como apurar entradas, saídas e comprometimento.
                    Solicite o extrato completo do período em PDF ou imagem nítida.
                  </p>
                </div>
              )}

              <div className="rounded-lg border border-black/5 p-3 text-xs dark:border-white/10">
                <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  <div>
                    <span className="text-muted-foreground">Cliente: </span>
                    <span className="font-medium">{report.client_name || '—'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">CPF: </span>
                    <span className="font-medium tabular-nums">{report.cpf || '—'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Banco: </span>
                    <span className="font-medium">
                      {report.bank || '—'}
                      {report.agency ? ` · Ag. ${report.agency}` : ''}
                      {report.account ? ` · Conta ${report.account}` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Período analisado: </span>
                    <span className="font-medium tabular-nums">
                      {report.period_start && report.period_end
                        ? `${report.period_start} a ${report.period_end}`
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Data da análise: </span>
                    <span className="font-medium tabular-nums">
                      {new Date(report.analyzed_at).toLocaleDateString('pt-BR')}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Lançamentos lidos: </span>
                    <span className="font-medium tabular-nums">{report.transactions_count}</span>
                  </div>
                </div>
              </div>

              {report.has_statement && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  <Metric label="Entradas" value={brl(report.total_inflows)} tone="positive" />
                  <Metric label="Saídas" value={brl(report.total_outflows)} tone="negative" />
                  <Metric
                    label="Resultado"
                    value={brl(report.result)}
                    tone={report.result < 0 ? 'negative' : 'positive'}
                  />
                  <Metric
                    label="Receita efetiva"
                    value={brl(report.effective_income)}
                    hint="exclui transf. própria, depósito e estorno"
                  />
                  <Metric
                    label="Média mensal entradas"
                    value={brl(report.avg_monthly_inflows)}
                    hint={`${report.period_months} mês(es)`}
                  />
                  <Metric
                    label="Comprometimento"
                    value={pct(report.commitment_pct)}
                    tone={report.commitment_pct > 100 ? 'negative' : 'neutral'}
                  />
                  <Metric
                    label="Apostas"
                    value={report.gambling.found ? brl(report.gambling.total) : 'NÃO'}
                    tone={report.gambling.found ? 'negative' : 'positive'}
                  />
                  <Metric
                    label="Financeiras"
                    value={report.financial_institutions.found ? 'SIM' : 'NÃO'}
                    hint={
                      report.financial_institutions.found
                        ? `${brl(report.financial_institutions.total)} · natureza a validar`
                        : undefined
                    }
                    tone={report.financial_institutions.found ? 'negative' : 'positive'}
                  />
                </div>
              )}

              <Section title="Resumo executivo obrigatório">
                <table className="w-full border-collapse">
                  <tbody>
                    <SummaryRow label="Cliente">{report.client_name || '—'}</SummaryRow>
                    <SummaryRow label="CPF">{report.cpf || '—'}</SummaryRow>
                    <SummaryRow label="Banco">{report.bank || '—'}</SummaryRow>
                    <SummaryRow label="Período analisado">
                      {report.period_start && report.period_end
                        ? `${report.period_start} a ${report.period_end}`
                        : '—'}
                    </SummaryRow>
                    <SummaryRow label="Total de entradas">{brl(report.total_inflows)}</SummaryRow>
                    <SummaryRow label="Receita efetiva identificada*">
                      {brl(report.effective_income)}
                    </SummaryRow>
                    <SummaryRow label="Total de saídas">{brl(report.total_outflows)}</SummaryRow>
                    <SummaryRow label="Resultado">
                      <span className={report.result < 0 ? 'text-red-600' : 'text-emerald-600'}>
                        {brl(report.result)}
                      </span>
                    </SummaryRow>
                    <SummaryRow label="Média mensal de entradas">
                      {brl(report.avg_monthly_inflows)}
                    </SummaryRow>
                    <SummaryRow label="Média mensal de saídas">
                      {brl(report.avg_monthly_outflows)}
                    </SummaryRow>
                    <SummaryRow label="Comprometimento das entradas">
                      {pct(report.commitment_pct)}
                    </SummaryRow>
                    <SummaryRow label="Apostas">{flagText(report.gambling)}</SummaryRow>
                    <SummaryRow label="Instituições financeiras">
                      {flagText(report.financial_institutions, { plain: true })}
                    </SummaryRow>
                    <SummaryRow label="Empréstimos">
                      {flagText(report.loans, { plain: true })}
                    </SummaryRow>
                    <SummaryRow label="Saldo negativo">
                      {report.negative_balance.found
                        ? `SIM - menor saldo ${brl(report.negative_balance.total)}`
                        : 'NÃO identificado'}
                    </SummaryRow>
                    <SummaryRow label="Cheque especial/limite">
                      {flagText(report.overdraft, { plain: true })}
                    </SummaryRow>
                    <SummaryRow label="Gastos discricionários relevantes">
                      {flagText(report.discretionary, { approx: true, plain: true })}
                    </SummaryRow>
                    <SummaryRow label="Previsibilidade das receitas">
                      {report.predictability}
                    </SummaryRow>
                    <SummaryRow label="Classificação financeira descritiva">
                      <span className="font-bold">{report.grade}</span>
                    </SummaryRow>
                  </tbody>
                </table>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  * {report.income_criteria}
                </p>
              </Section>

              <Section title="Leitura executiva">
                <p className="text-sm leading-relaxed text-[#111b21] dark:text-[#e9edef]">
                  {analysis.executive_reading}
                </p>
              </Section>

              {report.has_statement && report.top_inflows.length > 0 && (
                <Section title="Maiores entradas (excluídas as não-renda)">
                  <ul className="space-y-1 text-xs">
                    {report.top_inflows.map((item) => (
                      <li key={item.name} className="flex justify-between gap-3">
                        <span className="truncate">{item.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {brl(item.total)} · {pct(item.share_pct)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}

              {(report.payslip || report.employment) && (
                <Section title="Holerite e vínculo">
                  <div className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                    <div>
                      <span className="text-muted-foreground">Empregador: </span>
                      <span className="font-medium">
                        {report.employment?.employer || report.payslip?.employer || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Admissão: </span>
                      <span className="font-medium tabular-nums">
                        {report.employment?.since || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Salário contratual: </span>
                      <span className="font-medium tabular-nums">
                        {brl(report.payslip?.base_salary ?? report.employment?.salary ?? null)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Líquido do holerite: </span>
                      <span className="font-medium tabular-nums">
                        {brl(report.payslip?.net ?? null)}
                      </span>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-muted-foreground">Empréstimo no holerite: </span>
                      {report.payslip?.loans.length ? (
                        <span className="font-medium text-red-600">
                          SIM ·{' '}
                          {report.payslip.loans
                            .map((loan) => `${loan.label} (${brl(loan.amount)})`)
                            .join('; ')}
                        </span>
                      ) : (
                        <span className="font-medium text-emerald-600">NÃO identificado</span>
                      )}
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-muted-foreground">Crédito salarial no extrato: </span>
                      {report.salary_credit.found ? (
                        <span className="font-medium text-emerald-600">
                          SIM · {brl(report.salary_credit.total)}
                        </span>
                      ) : (
                        <span className="font-medium text-amber-700">Não comprovado</span>
                      )}
                    </div>
                  </div>
                </Section>
              )}

              <Section title="Conclusão">
                <div className="space-y-2 text-sm leading-relaxed text-[#111b21] dark:text-[#e9edef]">
                  {analysis.conclusion.split('\n\n').map((paragraph, index) => (
                    <p key={index}>{paragraph}</p>
                  ))}
                </div>
              </Section>

              {report.has_statement && (
                <Section title="Reconciliação do extrato">
                  <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4">
                    <div>
                      <span className="text-muted-foreground">Saldo inicial: </span>
                      <span className="tabular-nums">
                        {brl(report.reconciliation.opening_balance)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Saldo final: </span>
                      <span className="tabular-nums">
                        {brl(report.reconciliation.closing_balance)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Calculado: </span>
                      <span className="tabular-nums">
                        {brl(report.reconciliation.computed_closing)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Diferença: </span>
                      <span
                        className={cn(
                          'tabular-nums font-medium',
                          report.reconciliation.ok ? 'text-emerald-600' : 'text-amber-700'
                        )}
                      >
                        {brl(report.reconciliation.difference)}
                      </span>
                    </div>
                  </div>
                  {report.closing_balances_shown > 0 && (
                    <p className="text-[11px] text-muted-foreground">
                      {report.closing_balances_below_threshold} de{' '}
                      {report.closing_balances_shown} saldos de fechamento abaixo de{' '}
                      {brl(report.low_balance_threshold)}.
                    </p>
                  )}
                </Section>
              )}

              <Section title="Documentos analisados">
                {analysis.documents_analyzed.length ? (
                  <ul className="space-y-1 text-xs">
                    {analysis.documents_analyzed.map((doc) => (
                      <li key={doc.id} className="flex items-start gap-2">
                        {doc.ocr_used ? (
                          <ScanText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600" />
                        ) : (
                          <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <span className="min-w-0">
                          <span className="font-medium">{doc.name}</span>
                          <span className="text-muted-foreground">
                            {' '}
                            · {KIND_LABEL[doc.kind] || doc.kind} ·{' '}
                            {EXTRACTION_LABEL[doc.extraction] || doc.extraction}
                            {doc.chars ? ` · ${doc.chars} caracteres` : ''}
                            {doc.source === 'conversa' ? ' · da conversa' : ''}
                            {doc.error ? ` · ${doc.error}` : ''}
                          </span>
                          {doc.duplicate_of && (
                            <span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-medium text-amber-800">
                              reenvio ignorado
                            </span>
                          )}
                          <span className="text-muted-foreground">
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Nenhum documento localizado para este cliente.
                  </p>
                )}
                {analysis.documents_missing.length > 0 && (
                  <p className="text-xs text-amber-700">
                    Faltando: {analysis.documents_missing.join(', ')}
                  </p>
                )}
                {Object.entries(analysis.ocr_tooling).some(([, ok]) => !ok) && (
                  <p className="text-xs text-red-600">
                    Ferramentas de leitura ausentes no servidor:{' '}
                    {Object.entries(analysis.ocr_tooling)
                      .filter(([, ok]) => !ok)
                      .map(([name]) => name)
                      .join(', ')}
                  </p>
                )}
              </Section>

              {report.warnings.length > 0 && (
                <Section title="Ressalvas de leitura">
                  <ul className="list-disc space-y-1 pl-5 text-xs text-amber-700">
                    {report.warnings.map((warning, index) => (
                      <li key={index}>{warning}</li>
                    ))}
                  </ul>
                </Section>
              )}

              <div className="space-y-2 rounded-lg border border-black/5 bg-black/[0.02] p-3 dark:border-white/10 dark:bg-white/5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Declaração final
                </h4>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {analysis.disclaimer}
                </p>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {analysis.methodology}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Redação {analysis.narrative_source === 'ollama' ? 'assistida por IA' : 'padronizada'}
                  {analysis.model ? ` (${analysis.model})` : ''} · números apurados diretamente dos
                  documentos · {analysis.messages_used} mensagem(ns) na conversa · qualidade de
                  leitura {report.parse_quality}.
                </p>
              </div>
            </>
          )}
        </div>

        {!loading && analysis && (
          <div className="sticky bottom-0 flex flex-wrap gap-2 border-t border-black/5 bg-white/95 px-5 py-4 dark:border-white/10 dark:bg-[#1f2c34]/95">
            <Button variant="outline" onClick={onClose} className="flex-1 min-w-[100px]">
              Fechar
            </Button>
            <Button
              variant="outline"
              className="flex-1 min-w-[100px] border-red-300 text-red-700 hover:bg-red-50"
              disabled={rejectPending}
              onClick={onReject}
            >
              {rejectPending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Reprovar'}
            </Button>
            <Button
              className="flex-1 min-w-[100px] bg-[#00a884] hover:bg-[#008f72]"
              disabled={approvePending}
              onClick={onApprove}
            >
              {approvePending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Aprovar'}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
