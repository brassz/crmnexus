import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { ollamaService } from '../../infrastructure/ollama/ollama.service.js';
import { config } from '../../config/index.js';
import {
  clientDocumentService,
  type ClientDocumentRow,
} from './client-document.service.js';
import { resolveMessageMedia } from './message-media.service.js';
import {
  extractDocumentText,
  ocrToolingStatus,
  type ExtractedText,
} from './document-text.service.js';
import {
  buildFinancialReport,
  formatBRL,
  normalize,
  type FinancialReport,
} from './financial-report.service.js';

export type CreditRecommendation = 'libera' | 'nao_libera' | 'inconclusive';

export type DocumentKind =
  | 'extrato'
  | 'holerite'
  | 'ctps'
  | 'identidade'
  | 'residencia'
  | 'fatura'
  | 'outro';

export interface AnalyzedDocument {
  id: string;
  name: string;
  kind: DocumentKind;
  file_type: string | null;
  source: 'documentacao' | 'conversa';
  extraction: string;
  chars: number;
  pages: number;
  ocr_used: boolean;
  error?: string;
  /** Preenchido quando o mesmo documento foi enviado mais de uma vez. */
  duplicate_of?: string;
}

export interface CreditAnalysisResult {
  report: FinancialReport;
  recommendation: CreditRecommendation;
  executive_reading: string;
  conclusion: string;
  methodology: string;
  disclaimer: string;
  documents_analyzed: AnalyzedDocument[];
  documents_missing: string[];
  narrative_source: 'deterministica' | 'ollama';
  model: string | null;
  messages_used: number;
  ocr_tooling: Record<string, boolean>;
}

const DISCLAIMER =
  'A análise acima possui caráter informativo e descritivo e foi elaborada exclusivamente com base ' +
  'nos documentos disponibilizados. A decisão referente à eventual concessão de crédito deverá ser ' +
  'realizada pelo responsável pela operação conforme as políticas internas aplicáveis.';

/* ------------------------------------------------------------------ */
/* Classificação de documento                                          */
/* ------------------------------------------------------------------ */

/**
 * Fatura de consumo (telefonia, energia, água) tem muitos valores e a palavra
 * "débito", então sem este filtro ela cai no fallback e é somada como extrato.
 */
const BILL_PATTERN =
  /total a pagar|codigo de barras|danfe|nota fiscal eletronica|linhas dependentes|plano contratado|este boleto nao quita/;

const KIND_BY_CONTENT: Array<[DocumentKind, RegExp]> = [
  [
    'holerite',
    /demonstrativo de pagamento|contra ?cheque|holerite|total de proventos|liquido a receber|folha de pagamento|recibo de pagamento de salario/,
  ],
  [
    'extrato',
    /saldo anterior|extrato de conta|extrato consolidado|extrato de:|extrato bancario|lancamentos do periodo|saldo do dia|movimentacao entre|saldo \(r\$\)|credito \(r\$\)/,
  ],
  ['ctps', /carteira de trabalho|ctps|contrato de trabalho|data de admissao|vinculo empregaticio/],
  [
    'identidade',
    /registro geral|carteira nacional de habilitacao|documento de identidade|orgao emissor|filiacao/,
  ],
  ['residencia', /comprovante de residencia|conta de energia|energia eletrica|conta de agua/],
];

const KIND_BY_NAME: Array<[DocumentKind, RegExp]> = [
  ['extrato', /extrato|bancari|conta.?corrente/],
  ['holerite', /holerite|contracheque|contra.?cheque|demonstrativo|folha.?pag|salario|provento/],
  ['ctps', /ctps|carteira.?trabalho|admissao|contrato.?trabalho/],
  ['identidade', /\brg\b|cnh|identidade|documento.?pessoal/],
  ['residencia', /residencia|endereco|comprovante.?resid/],
];

function countMoneyTokens(text: string): number {
  return (text.match(/\d{1,3}(?:\.\d{3})*,\d{2}/g) || []).length;
}

function countDatedLines(text: string): number {
  return text.split('\n').filter((line) => /\b\d{2}\/\d{2}(?:\/\d{2,4})?\b/.test(line)).length;
}

function classifyDocument(name: string, text: string): DocumentKind {
  const contentKey = normalize(text);
  if (BILL_PATTERN.test(contentKey)) return 'fatura';

  for (const [kind, pattern] of KIND_BY_CONTENT) {
    if (pattern.test(contentKey)) return kind;
  }

  const nameKey = normalize(name);
  for (const [kind, pattern] of KIND_BY_NAME) {
    if (pattern.test(nameKey)) return kind;
  }

  // Extrato sem cabeçalho legível: exige saldo + série de linhas datadas,
  // senão qualquer fatura com muitos valores entraria como extrato.
  if (
    countMoneyTokens(text) >= 10 &&
    /\bsaldo\b/.test(contentKey) &&
    countDatedLines(text) >= 6
  ) {
    return 'extrato';
  }
  return 'outro';
}

/* ------------------------------------------------------------------ */
/* Redação determinística                                              */
/* ------------------------------------------------------------------ */

function pct(value: number): string {
  return `${value.toFixed(2).replace('.', ',')}%`;
}

function joinPt(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

function buildExecutiveReading(report: FinancialReport): string {
  if (!report.has_statement) {
    return (
      'Não foi possível reconhecer lançamentos bancários nos documentos disponibilizados. ' +
      'Sem extrato legível não há base para apurar entradas, saídas ou comprometimento de renda, ' +
      'de modo que a movimentação financeira permanece não avaliada.'
    );
  }

  const positives: string[] = [];
  const negatives: string[] = [];

  if (report.employment?.active && report.employment.employer) {
    positives.push(
      `há vínculo empregatício formal ativo com ${report.employment.employer}` +
        (report.employment.since ? ` desde ${report.employment.since}` : '')
    );
  } else if (report.payslip?.base_salary) {
    positives.push('há holerite com salário contratual documentado');
  }

  const absences: string[] = [];
  if (!report.gambling.found) absences.push('apostas');
  if (!report.loans.found) absences.push('empréstimos');
  if (!report.negative_balance.found) absences.push('saldo negativo');
  if (absences.length) {
    positives.push(`ausência de ${joinPt(absences)} identificados`);
  }
  if (report.reconciliation.ok) {
    positives.push('extrato reconciliado entre saldo inicial, lançamentos e saldo final');
  }

  if (!report.salary_credit.found) {
    negatives.push('o extrato não apresenta crédito salarial reconhecível do empregador');
  }
  const top = report.top_inflows[0];
  if (top && top.share_pct >= 25) {
    negatives.push(
      `as entradas estão concentradas em ${top.name} (${formatBRL(top.total)}, ${pct(top.share_pct)} do total)`
    );
  }
  if (report.result < 0) {
    negatives.push(`as saídas superaram as entradas em ${formatBRL(Math.abs(report.result))}`);
  } else if (report.commitment_pct > 85) {
    negatives.push(`as saídas consumiram ${pct(report.commitment_pct)} das entradas`);
  }
  if (report.closing_balances_shown > 0 && report.closing_balances_below_threshold > 0) {
    negatives.push(
      `${report.closing_balances_below_threshold} dos ${report.closing_balances_shown} saldos de ` +
        `fechamento exibidos ficaram abaixo de ${formatBRL(report.low_balance_threshold)}`
    );
  }
  if (report.gambling.found) {
    negatives.push(
      `foram identificadas movimentações com casas de apostas totalizando ${formatBRL(report.gambling.total)}`
    );
  }
  if (report.overdraft.found) {
    negatives.push('houve uso de cheque especial ou limite');
  }

  const parts: string[] = [];
  if (positives.length) {
    parts.push(`${joinPt(positives).replace(/^h/, 'H')}.`);
  }
  if (negatives.length) {
    parts.push(`${positives.length ? 'Em contrapartida, ' : ''}${joinPt(negatives)}.`);
  }
  if (!parts.length) {
    parts.push('A movimentação do período não apresentou pontos de atenção relevantes.');
  }
  return parts.join(' ');
}

function buildConclusion(report: FinancialReport): string {
  if (!report.has_statement) {
    return (
      'A documentação recebida não permitiu apuração da movimentação bancária. ' +
      'Recomenda-se solicitar ao cliente o extrato bancário completo do período, em PDF ' +
      'legível ou imagem de boa qualidade, para que entradas, saídas e comprometimento de ' +
      'renda possam ser reconciliados. Enquanto isso, a análise permanece inconclusiva.'
    );
  }

  const paragraphs: string[] = [];

  /* 1. Documentação e vínculo */
  const docSentences: string[] = [];
  if (report.employment?.employer) {
    docSentences.push(
      `O vínculo empregatício consta com ${report.employment.employer}` +
        (report.employment.since ? `, com admissão em ${report.employment.since}` : '') +
        (report.employment.active === false ? ', com registro de desligamento' : '') +
        '.'
    );
  }
  if (report.payslip?.base_salary) {
    docSentences.push(
      `O holerite${report.payslip.reference ? ` de ${report.payslip.reference}` : ''} ` +
        `registra salário contratual de ${formatBRL(report.payslip.base_salary)}` +
        (report.payslip.net ? `, com líquido de ${formatBRL(report.payslip.net)}` : '') +
        '.'
    );
  }
  if (report.payslip?.loans.length) {
    docSentences.push(
      `Foram localizados descontos de empréstimo no holerite: ` +
        `${report.payslip.loans.map((loan) => `${loan.label} (${formatBRL(loan.amount)})`).join('; ')}.`
    );
  } else if (report.payslip) {
    docSentences.push('Não foram localizados descontos de empréstimo consignado no holerite.');
  }
  if (report.payslip?.base_salary && !report.salary_credit.found) {
    docSentences.push(
      'Apesar disso, o extrato não apresenta lançamento reconhecível como salário ou pagamento do ' +
        'empregador, de modo que a passagem da renda formal por esta conta não ficou comprovada.'
    );
  }
  if (docSentences.length) paragraphs.push(docSentences.join(' '));

  /* 2. Fluxo de caixa do período */
  const flow: string[] = [];
  flow.push(
    `No período de ${report.period_start || 'início não identificado'} a ` +
      `${report.period_end || 'fim não identificado'}, a conta recebeu ` +
      `${formatBRL(report.total_inflows)} e apresentou ${formatBRL(report.total_outflows)} em saídas, ` +
      `resultando em fluxo de caixa de ${formatBRL(report.result)}.`
  );
  if (report.top_inflows.length) {
    flow.push(
      `As maiores entradas concentraram-se em ` +
        `${report.top_inflows
          .slice(0, 3)
          .map((item) => `${item.name} (${formatBRL(item.total)})`)
          .join(', ')}.`
    );
  }
  if (report.income_exclusions.length) {
    flow.push(
      `Foram separados da renda ` +
        `${report.income_exclusions
          .map((item) => `${formatBRL(item.amount)} de ${item.label.toLowerCase()}`)
          .join(', ')}, resultando em receita efetiva identificada de ` +
        `${formatBRL(report.effective_income)}.`
    );
  }
  paragraphs.push(flow.join(' '));

  /* 3. Achados e ausências */
  const findings: string[] = [];
  const notFound: string[] = [];
  if (!report.gambling.found) notFound.push('casas de apostas');
  if (!report.loans.found) notFound.push('empréstimos ou financiamentos');
  if (!report.negative_balance.found) notFound.push('saldo negativo');
  if (!report.overdraft.found) notFound.push('uso de cheque especial');
  if (notFound.length) {
    findings.push(`Não foram identificadas movimentações com ${joinPt(notFound)}.`);
  }
  if (report.gambling.found) {
    findings.push(
      `Foram identificados ${report.gambling.count} lançamento(s) com casas de apostas, ` +
        `totalizando ${formatBRL(report.gambling.total)}.`
    );
  }
  if (report.loans.found) {
    findings.push(
      `Foram identificados ${report.loans.count} lançamento(s) de empréstimo ou financiamento, ` +
        `totalizando ${formatBRL(report.loans.total)}.`
    );
  }
  if (report.financial_institutions.found) {
    findings.push(
      `Foi localizado pagamento a instituição financeira totalizando ` +
        `${formatBRL(report.financial_institutions.total)}, cuja finalidade não pode ser ` +
        `determinada pelo extrato.`
    );
  }
  if (report.discretionary.found) {
    findings.push(
      `Os gastos discricionários claramente identificáveis foram estimados de forma ` +
        `conservadora em ${formatBRL(report.discretionary.total)}.`
    );
  }
  if (findings.length) paragraphs.push(findings.join(' '));

  /* 4. Ponto de atenção e classificação */
  const closing: string[] = [];
  closing.push(
    `O principal ponto de atenção é a liquidez e a previsibilidade: as saídas equivaleram a ` +
      `${pct(report.commitment_pct)} das entradas` +
      (report.closing_balances_shown > 0
        ? ` e ${report.closing_balances_below_threshold} dos ${report.closing_balances_shown} ` +
          `saldos de fechamento explicitados ficaram abaixo de ${formatBRL(report.low_balance_threshold)}`
        : '') +
      `. A previsibilidade das receitas foi classificada como ${report.predictability} — ` +
      `${report.predictability_reason}`
  );
  closing.push(
    `Por essa combinação, a movimentação recebeu classificação financeira descritiva ` +
      `${report.grade} (${report.grade_reason}), recomendando-se análise humana mais aprofundada` +
      (report.top_inflows.length
        ? ' e, se necessário, validação da origem das maiores entradas'
        : '') +
      (report.payslip?.base_salary && !report.salary_credit.found
        ? ' e do recebimento salarial em outra conta'
        : '') +
      '.'
  );
  if (report.warnings.length) {
    closing.push(`Ressalvas de leitura: ${report.warnings.join(' ')}`);
  }
  paragraphs.push(closing.join(' '));

  return paragraphs.join('\n\n');
}

function buildMethodology(report: FinancialReport, docCount: number): string {
  const steps = [
    `leitura integral dos ${docCount} documento(s) disponibilizados`,
    report.reconciliation.ok
      ? 'reconciliação do saldo inicial + entradas - saídas = saldo final'
      : 'tentativa de reconciliação do saldo inicial com os lançamentos apurados',
    'separação de transferência própria, estorno e depósito sem origem econômica',
    'classificação conservadora de apostas e gastos discricionários',
    'revisão das maiores movimentações',
  ];
  return `Metodologia de conferência: ${steps.join(', ')}.`;
}

function gradeToRecommendation(report: FinancialReport): CreditRecommendation {
  if (!report.has_statement) return 'inconclusive';
  if (report.grade === 'A' || report.grade === 'B') return 'libera';
  if (report.grade === 'D' || report.grade === 'E') return 'nao_libera';
  return 'inconclusive';
}

/* ------------------------------------------------------------------ */
/* Polimento opcional via Ollama                                       */
/* ------------------------------------------------------------------ */

/**
 * O VPS roda Ollama em CPU a ~2 tokens/s, então a redação por LLM fica atrás de
 * uma flag. Os números nunca vêm do modelo — apenas o texto corrido.
 */
async function polishNarrative(
  report: FinancialReport,
  fallback: { executive_reading: string; conclusion: string }
): Promise<{ executive_reading: string; conclusion: string; source: 'deterministica' | 'ollama'; model: string | null }> {
  if (process.env.CREDIT_NARRATIVE_LLM !== '1' || !ollamaService.isConfigured()) {
    return { ...fallback, source: 'deterministica', model: null };
  }

  const model = process.env.OLLAMA_CREDIT_MODEL || config.ollama.model || 'llama3.2:1b';
  const facts = [
    `cliente=${report.client_name || 'n/d'}`,
    `banco=${report.bank || 'n/d'}`,
    `periodo=${report.period_start} a ${report.period_end}`,
    `entradas=${formatBRL(report.total_inflows)}`,
    `receita_efetiva=${formatBRL(report.effective_income)}`,
    `saidas=${formatBRL(report.total_outflows)}`,
    `resultado=${formatBRL(report.result)}`,
    `comprometimento=${pct(report.commitment_pct)}`,
    `apostas=${report.gambling.found ? formatBRL(report.gambling.total) : 'nao'}`,
    `emprestimos=${report.loans.found ? formatBRL(report.loans.total) : 'nao'}`,
    `previsibilidade=${report.predictability}`,
    `classificacao=${report.grade}`,
  ].join('\n');

  const parsed = await ollamaService.chatJson({
    system:
      'Você redige laudos de análise financeira em português do Brasil, tom formal e descritivo. ' +
      'Use EXCLUSIVAMENTE os números fornecidos, sem inventar valores nem recalcular. ' +
      'Responda apenas JSON: {"leitura_executiva":"2 a 3 frases","conclusao":"1 paragrafo"}',
    user: facts,
    temperature: 0.2,
    timeoutMs: 220_000,
    model,
    numPredict: 320,
    numCtx: 2048,
    keepAlive: '45m',
  });

  const reading = typeof parsed?.leitura_executiva === 'string' ? parsed.leitura_executiva.trim() : '';
  const conclusion = typeof parsed?.conclusao === 'string' ? parsed.conclusao.trim() : '';
  if (reading.length < 60 || conclusion.length < 80) {
    console.warn('[CreditAnalysis] redação do Ollama insuficiente; mantendo determinística');
    return { ...fallback, source: 'deterministica', model: null };
  }
  return { executive_reading: reading, conclusion, source: 'ollama', model };
}

/* ------------------------------------------------------------------ */
/* Serviço                                                             */
/* ------------------------------------------------------------------ */

type ConversationRow = {
  id: string;
  tenant_id: string;
  client_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  instance_id?: string | null;
  clients?: { id?: string; name?: string; cpf?: string; cnpj?: string; phone?: string } | null;
};

type MsgRow = {
  id: string;
  direction: string;
  type?: string;
  content?: string | null;
  media_url?: string | null;
  media_mime_type?: string | null;
  media_filename?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string;
};

type InstanceRow = {
  instance_name?: string;
  integration_type?: string | null;
  settings?: Record<string, unknown> | null;
};

const MAX_ARCHIVED_DOCS = 12;
const MAX_CHAT_MEDIA = 8;

export class CreditAnalysisService {
  private db = getSupabaseAdmin();

  private async loadConversation(
    tenantId: string,
    conversationId: string
  ): Promise<ConversationRow> {
    const withClient = await this.db
      .from('conversations')
      .select(
        'id, tenant_id, client_id, contact_name, contact_phone, instance_id, clients(id, name, cpf, cnpj, phone)'
      )
      .eq('id', conversationId)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    if (!withClient.error && withClient.data) return withClient.data as ConversationRow;
    if (withClient.error) {
      console.warn('[CreditAnalysis] conversa join:', withClient.error.message);
    }

    const plain = await this.db
      .from('conversations')
      .select('id, tenant_id, client_id, contact_name, contact_phone, instance_id')
      .eq('id', conversationId)
      .maybeSingle();

    if (plain.error || !plain.data) {
      throw new Error(`Conversa não encontrada (${plain.error?.message || conversationId})`);
    }
    return plain.data as ConversationRow;
  }

  private async loadMessages(
    conversationId: string,
    tenantId: string
  ): Promise<MsgRow[]> {
    const full = await this.db
      .from('messages')
      .select(
        'id, direction, type, content, media_url, media_mime_type, media_filename, metadata, created_at'
      )
      .eq('conversation_id', conversationId)
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: true })
      .limit(400);

    if (!full.error) return (full.data || []) as MsgRow[];
    console.warn('[CreditAnalysis] messages:', full.error.message);

    const basic = await this.db
      .from('messages')
      .select('id, direction, type, content, media_url, created_at')
      .eq('conversation_id', conversationId)
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: true })
      .limit(400);
    if (basic.error) throw new Error(basic.error.message);
    return (basic.data || []) as MsgRow[];
  }

  private async loadArchivedDocuments(
    conversation: ConversationRow,
    params: { tenantId: string; conversationId: string; userId: string; role: string }
  ): Promise<ClientDocumentRow[]> {
    const documents: ClientDocumentRow[] = [];

    if (conversation.client_id) {
      try {
        const { data, error } = await this.db
          .from('client_documents')
          .select('*')
          .eq('tenant_id', conversation.tenant_id)
          .eq('client_id', conversation.client_id)
          .order('created_at', { ascending: false })
          .limit(50);
        if (error) throw error;
        documents.push(...((data || []) as ClientDocumentRow[]));
      } catch (err) {
        console.warn('[CreditAnalysis] docs:', err instanceof Error ? err.message : err);
        try {
          documents.push(
            ...(await clientDocumentService.list(
              params.tenantId,
              { userId: params.userId, role: params.role as never },
              { clientId: conversation.client_id }
            ))
          );
        } catch {
          /* segue com o que houver */
        }
      }
    }

    try {
      const { data } = await this.db
        .from('client_documents')
        .select('*')
        .eq('tenant_id', conversation.tenant_id)
        .eq('conversation_id', params.conversationId)
        .limit(50);
      const seen = new Set(documents.map((doc) => doc.id));
      for (const row of (data || []) as ClientDocumentRow[]) {
        if (!seen.has(row.id)) documents.push(row);
      }
    } catch {
      /* coluna conversation_id pode não existir */
    }

    return documents.slice(0, MAX_ARCHIVED_DOCS);
  }

  /** Lê mídia enviada no chat que ainda não foi arquivada na Documentação. */
  private async analyzeChatMedia(
    messages: MsgRow[],
    instance: InstanceRow | null,
    alreadyArchived: Set<string>
  ): Promise<AnalyzedDocument[]> {
    const candidates = messages
      .filter(
        (msg) =>
          msg.direction === 'inbound' &&
          (msg.type === 'document' || msg.type === 'image') &&
          !alreadyArchived.has(msg.id)
      )
      .slice(-MAX_CHAT_MEDIA);

    if (!candidates.length) return [];

    const results: AnalyzedDocument[] = [];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chatmedia-'));

    try {
      for (const msg of candidates) {
        const label = msg.media_filename || `${msg.type}-${msg.id.slice(0, 8)}`;
        try {
          const media = await resolveMessageMedia({
            type: String(msg.type),
            media_url: msg.media_url,
            media_mime_type: msg.media_mime_type,
            media_filename: msg.media_filename,
            metadata: msg.metadata,
            whatsapp_instances: instance,
          });
          const ext = path.extname(media.fileName || label) || '.bin';
          const file = path.join(dir, `${msg.id}${ext}`);
          fs.writeFileSync(file, Buffer.from(media.base64, 'base64'));

          const extracted = await extractDocumentText(file, media.mimetype);
          results.push({
            id: msg.id,
            name: media.fileName || label,
            kind: classifyDocument(media.fileName || label, extracted.text),
            file_type: media.mimetype,
            source: 'conversa',
            extraction: extracted.method,
            chars: extracted.chars,
            pages: extracted.pages,
            ocr_used: extracted.ocr_used,
            error: extracted.error,
          });
          (results[results.length - 1] as AnalyzedDocument & { _text?: string })._text =
            extracted.text;
        } catch (err) {
          console.warn(
            '[CreditAnalysis] mídia do chat falhou:',
            label,
            err instanceof Error ? err.message : err
          );
        }
      }
    } finally {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }

    return results;
  }

  async analyzeConversation(params: {
    tenantId: string;
    conversationId: string;
    userId: string;
    role: string;
  }): Promise<CreditAnalysisResult> {
    const conversation = await this.loadConversation(params.tenantId, params.conversationId);
    const messages = await this.loadMessages(params.conversationId, conversation.tenant_id);
    const archived = await this.loadArchivedDocuments(conversation, params);

    const analyzed: Array<AnalyzedDocument & { _text?: string }> = [];

    for (const doc of archived) {
      let extracted: ExtractedText = {
        text: '',
        method: 'none',
        chars: 0,
        pages: 0,
        ocr_used: false,
      };
      try {
        const disk = clientDocumentService.resolveDiskPath(doc);
        extracted = await extractDocumentText(disk, doc.file_type);
      } catch (err) {
        extracted.error = err instanceof Error ? err.message : 'arquivo indisponível';
      }
      analyzed.push({
        id: doc.id,
        name: doc.name,
        kind: classifyDocument(doc.name, extracted.text),
        file_type: doc.file_type,
        source: 'documentacao',
        extraction: extracted.method,
        chars: extracted.chars,
        pages: extracted.pages,
        ocr_used: extracted.ocr_used,
        error: extracted.error,
        _text: extracted.text,
      });
    }

    let instance: InstanceRow | null = null;
    if (conversation.instance_id) {
      const { data } = await this.db
        .from('whatsapp_instances')
        .select('instance_name, integration_type, settings')
        .eq('id', conversation.instance_id)
        .maybeSingle();
      instance = (data as InstanceRow) || null;
    }

    const archivedMessageIds = new Set(
      archived.map((doc) => doc.message_id).filter((id): id is string => Boolean(id))
    );
    const chatMedia = await this.analyzeChatMedia(messages, instance, archivedMessageIds);
    analyzed.push(...(chatMedia as Array<AnalyzedDocument & { _text?: string }>));

    // O cliente costuma reenviar o mesmo extrato; sem deduplicar por conteúdo
    // o texto entra duas vezes e dobra entradas, saídas e lançamentos.
    const seenText = new Set<string>();
    for (const doc of analyzed) {
      const text = doc._text?.trim();
      if (!text) continue;
      const fingerprint = crypto.createHash('sha1').update(text).digest('hex');
      if (seenText.has(fingerprint)) {
        doc.duplicate_of = fingerprint;
        doc._text = undefined;
        continue;
      }
      seenText.add(fingerprint);
    }

    const textsByKind = (kind: DocumentKind): string =>
      analyzed
        .filter((doc) => doc.kind === kind && doc._text)
        .map((doc) => doc._text as string)
        .join('\n\n');

    const clientName = conversation.clients?.name || conversation.contact_name || null;
    const clientCpf = conversation.clients?.cpf || null;

    const report = buildFinancialReport({
      statementText: textsByKind('extrato'),
      payslipText: textsByKind('holerite') || undefined,
      employmentText: textsByKind('ctps') || undefined,
      clientNameHint: clientName,
      cpfHint: clientCpf,
    });

    const kinds = new Set(analyzed.map((doc) => doc.kind));
    const documentsMissing: string[] = [];
    if (!kinds.has('extrato')) documentsMissing.push('Extrato bancário');
    if (!kinds.has('holerite')) documentsMissing.push('Holerite / contracheque');
    if (!kinds.has('ctps')) documentsMissing.push('Comprovação de vínculo (CTPS)');
    if (!kinds.has('identidade')) documentsMissing.push('Documento de identidade');

    const fallback = {
      executive_reading: buildExecutiveReading(report),
      conclusion: buildConclusion(report),
    };
    const narrative = await polishNarrative(report, fallback);

    const documents: AnalyzedDocument[] = analyzed.map(({ _text, ...rest }) => rest);

    console.info(
      '[CreditAnalysis] concluída',
      `docs=${documents.length}`,
      `extrato=${kinds.has('extrato')}`,
      `lancamentos=${report.transactions_count}`,
      `classificacao=${report.grade}`,
      `reconciliado=${report.reconciliation.ok}`
    );

    return {
      report,
      recommendation: gradeToRecommendation(report),
      executive_reading: narrative.executive_reading,
      conclusion: narrative.conclusion,
      methodology: buildMethodology(report, documents.length),
      disclaimer: DISCLAIMER,
      documents_analyzed: documents,
      documents_missing: documentsMissing,
      narrative_source: narrative.source,
      model: narrative.model,
      messages_used: messages.length,
      ocr_tooling: await ocrToolingStatus(),
    };
  }
}

export const creditAnalysisService = new CreditAnalysisService();
