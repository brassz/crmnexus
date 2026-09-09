import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { evolutionApi } from '../../infrastructure/evolution/evolution-api.service.js';
import {
  resolveSendRecipient,
  applyConversationContactName,
  applyConversationClientCpf,
  applyConversationClientCnpj,
  applyConversationEmergencyContact,
  isNameVariable,
  isCpfVariable,
  isCnpjVariable,
  sanitizeCnpj,
  sanitizeCpf,
  sanitizeEmergencyPhone,
  sanitizePersonName,
  normalizePhone,
} from './whatsapp.service.js';
import {
  getAutomationSession,
  saveAutomationSession,
  updateAutomationSession,
  deleteAutomationSession,
  indexPosCobrancaSessionByPhone,
  findPosCobrancaConversationByPhone,
  clearPosCobrancaPhoneIndex,
  coalesceRapidInput,
} from '../../infrastructure/cache/automation-session.store.js';
import {
  isValidCpfDigits,
  listOpenLoansForPosCheck,
  lookupClientByCpf,
  lookupClientByPhone,
  lookupForPosPaymentCheck,
  normalizeCpf,
} from '../../infrastructure/cobranca/cobranca-client-lookup.js';
import {
  buildExistingClientActiveMessage,
  buildExistingClientOverdueMessage,
  buildPixOnlyMessage,
  buildPosCobrancaPixValuesMessage,
  formatCurrencyBr,
} from '../../infrastructure/cobranca/cobranca-messages.js';
import { formatDateBr, todayBrazil } from '../../infrastructure/cobranca/date-brazil.js';
import {
  isMetaAuthError,
  metaAuthErrorMessage,
  validateMetaAccessToken,
  sendMetaTextMessage,
} from '../../infrastructure/meta/meta-cloud.service.js';
import { getIntegrationType } from './whatsapp-access.service.js';
import { whatsappInstanceService } from './whatsapp-instance.service.js';
import { resolveDatacrazyMetaCredentials } from './datacrazy-meta-credentials.js';
import { config } from '../../config/index.js';
import { isPosCobrancaAutomation, POS_COBRANCA_FLOW } from '../automations/nexus-pos-cobranca.flow.js';
import { NEXUS_WELCOME_FLOW } from '../automations/nexus-welcome.flow.js';
import {
  NEXUS_WELCOME_PJ_FLOW,
  isWelcomePjAutomation,
} from '../automations/nexus-welcome-pj.flow.js';
import {
  CREDIT_APPROVAL_AUTOMATION,
  CREDIT_APPROVAL_FLOW,
  CREDIT_APPROVAL_MESSAGE,
  CREDIT_APPROVAL_PJ_MESSAGE,
  isCreditApprovalAutomation,
} from '../automations/nexus-credit-approval.flow.js';
import {
  CREDIT_REJECTION_AUTOMATION,
  CREDIT_REJECTION_FLOW,
  isCreditRejectionAutomation,
} from '../automations/nexus-credit-rejection.flow.js';
import { matchFrancaCity, matchWelcomeCity, NEXUS_PJ_CITIES_LABEL } from '../../shared/constants/welcome-cities.js';
import { isNexusAtendimentoInstance } from '../../shared/constants/nexus-atendimento.js';
import {
  defaultWelcomeDocVariables,
  interpretWelcomeActivity,
  interpretWelcomeAddress,
  interpretWelcomeCityAttempt,
  interpretWelcomeEmail,
  interpretWelcomeName,
  interpretWelcomeProfession,
  isBlockedWelcomeProfession,
  isLikelyCityAnswer,
  isPublicEmployeeProfession,
} from '../automations/welcome-input-interpreter.js';
import { leadService } from './lead.service.js';
import type {
  ClientLoanLookup,
  ClientLookupResult,
  PosLoanChoiceItem,
} from '../../shared/types/cobranca-client.types.js';
import type { AutomationFlow, AutomationFlowNode, AutomationSession } from '../../shared/types/automation.types.js';

interface InboundContext {
  tenantId: string;
  instanceId: string;
  instanceName: string;
  conversationId: string;
  messageContent: string;
}

function interpolate(text: string, variables: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => variables[key] || '');
}

function normalizeMenuChoice(content: string): string {
  const trimmed = content.trim();
  const digit = trimmed.replace(/[^\d]/g, '');
  if (['1', '2', '3', '4'].includes(digit)) return digit;
  if (['1', '2', '3', '4'].includes(trimmed)) return trimmed;
  return trimmed;
}

function isPixRequest(content: string): boolean {
  const text = content.trim().toLowerCase();
  return /\bpix\b/.test(text) || text.includes('chave pix');
}

const MENU_NODE_IDS = new Set([
  'await_existing_option',
  'await_existing_followup',
  'await_option',
  'await_pos_option',
  'await_pos_followup',
]);

function shouldApplyPixShortcut(session: AutomationSession, content: string): boolean {
  if (!isPixRequest(content)) return false;
  if (!MENU_NODE_IDS.has(session.current_node)) return true;
  const choice = normalizeMenuChoice(content);
  return !['1', '2', '3', '4'].includes(choice);
}

function isWelcomePjSession(session: AutomationSession): boolean {
  return session.variables.flow_kind === 'welcome_pj';
}

const WELCOME_PJ_NODE_PREFIXES = [
  'ask_atividade',
  'await_atividade',
  'ask_tempo_cnpj',
  'await_tempo_cnpj',
  'invalid_tempo_cnpj',
  'ask_fatura',
  'await_fatura',
  'invalid_fatura',
  'ask_email',
  'await_email',
  'ask_company_address',
  'await_company_address',
  'ask_company_phone',
  'await_company_phone',
  'ask_avalista_type',
  'await_avalista_type',
  'invalid_avalista_type',
  'ask_avalista_name',
  'await_avalista_name',
  'ask_avalista_doc',
  'await_avalista_doc',
  'ask_avalista_phone',
  'await_avalista_phone',
  'loan_explain_2000',
  'ask_docs_confirm_2000',
  'await_docs_confirm_2000',
  'invalid_docs_confirm_2000',
  'ask_documents_2000',
];

function looksLikeWelcomePjNode(nodeId: string): boolean {
  return WELCOME_PJ_NODE_PREFIXES.includes(nodeId);
}

export function isWelcomeSlashCommand(content: string): boolean {
  const cmd = content.trim().toLowerCase();
  return cmd === '/boasvindas' || cmd === '/boas-vindas';
}

function isoToBrazilDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

const LOAN_CHOICE_EMOJI = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];

function buildPosLoanListMessage(loans: PosLoanChoiceItem[]): string {
  const blocks = loans.map((loan, index) => {
    const n = index + 1;
    const label = LOAN_CHOICE_EMOJI[index] || `*${n}*`;
    return `${label} Contrato *${loan.idPreview}*
📅 Vencimento: ${formatDateBr(loan.dueDate)}
💰 Valor: ${formatCurrencyBr(loan.total)}`;
  });

  return `Encontramos *${loans.length}* contratos em aberto. Qual deseja verificar?

${blocks.join('\n\n')}

Digite o *número* do contrato.`;
}

function lookupToPosVariables(lookup: ClientLoanLookup): Record<string, string> {
  const quitacao = Number(lookup.capital || 0) + Number(lookup.interest || 0);
  const pixMessage = buildPosCobrancaPixValuesMessage({
    quitacao,
    aluguel: Number(lookup.interest || 0),
    pixKey: lookup.pix.key,
  });

  const lastPaymentDate = lookup.lastPaymentAt
    ? formatDateBr(isoToBrazilDate(lookup.lastPaymentAt))
    : '';

  return {
    cliente_tipo: 'cobranca',
    cliente_vencido: lookup.isOverdue ? 'true' : 'false',
    empresa: lookup.brand,
    loan_company_id: lookup.companyId,
    loan_id: lookup.loanId,
    nome: lookup.clientName,
    cpf: lookup.clientCpf || '',
    pix_banco: lookup.pix.bank,
    pix_titular: lookup.pix.holder,
    pix_chave: lookup.pix.key,
    pix_message: buildPixOnlyMessage({
      brand: lookup.brand,
      clientName: lookup.clientName,
      pix: lookup.pix,
    }),
    pos_pix_message: pixMessage,
    valor_quitacao: formatCurrencyBr(quitacao),
    valor_aluguel: formatCurrencyBr(Number(lookup.interest || 0)),
    data_vencimento: formatDateBr(lookup.dueDate),
    data_pagamento: lastPaymentDate,
    last_payment_at: lookup.lastPaymentAt || '',
  };
}

function lookupToVariables(lookup: ClientLoanLookup): Record<string, string> {
  const today = todayBrazil();
  const existingMessage = lookup.isOverdue
    ? buildExistingClientOverdueMessage({
        brand: lookup.brand,
        clientName: lookup.clientName,
        dueDate: lookup.dueDate,
        total: lookup.total,
        capital: lookup.capital,
        interest: lookup.interest,
        fine: lookup.fine,
      })
    : buildExistingClientActiveMessage({
        brand: lookup.brand,
        clientName: lookup.clientName,
        dueDate: lookup.dueDate,
        total: lookup.total,
        capital: lookup.capital,
        interest: lookup.interest,
        minimumPayment: lookup.minimumPayment,
        isDueToday: lookup.dueDate === today,
      });

  const pixMessage = buildPixOnlyMessage({
    brand: lookup.brand,
    clientName: lookup.clientName,
    pix: lookup.pix,
  });

  return {
    cliente_tipo: 'existente',
    cliente_vencido: lookup.isOverdue ? 'true' : 'false',
    empresa: lookup.brand,
    loan_company_id: lookup.companyId,
    loan_id: lookup.loanId,
    pix_banco: lookup.pix.bank,
    pix_titular: lookup.pix.holder,
    pix_chave: lookup.pix.key,
    existing_client_message: existingMessage,
    pix_message: pixMessage,
  };
}

export class AutomationExecutorService {
  private db = getSupabaseAdmin();

  async triggerWelcomeForConversation(tenantId: string, conversationId: string) {
    const { data: conversation } = await this.db
      .from('conversations')
      .select('id, remote_jid, contact_phone, status, is_group, instance_id, whatsapp_instances(instance_name, name, phone_number, integration_type, admin_only, settings)')
      .eq('id', conversationId)
      .eq('tenant_id', tenantId)
      .single();

    if (!conversation) throw new Error('Conversa não encontrada');
    if (conversation.is_group) throw new Error('Comando não disponível em grupos');

    const instance = conversation.whatsapp_instances as {
      instance_name?: string;
      integration_type?: string;
      admin_only?: boolean;
      settings?: Record<string, unknown>;
      name?: string;
      phone_number?: string;
    } | null;
    if (!instance?.instance_name) throw new Error('Instância WhatsApp não encontrada');

    await this.ensureCloudReady(tenantId, {
      instance_name: instance.instance_name,
      integration_type: instance.integration_type,
      admin_only: instance.admin_only,
      settings: instance.settings,
    });

    const { data: instanceRow } = await this.db
      .from('whatsapp_instances')
      .select('id, name, instance_name, phone_number')
      .eq('id', conversation.instance_id)
      .maybeSingle();

    const usePj = isNexusAtendimentoInstance(instanceRow || instance);
    const automation = await this.findWelcomeAutomation(tenantId, false, usePj);
    if (!automation) {
      throw new Error('Automação de boas-vindas não encontrada. Crie ou ative em Automações.');
    }

    const flow = usePj
      ? NEXUS_WELCOME_PJ_FLOW
      : ((automation.flow as AutomationFlow) || NEXUS_WELCOME_FLOW);
    await deleteAutomationSession(conversationId);

    const session: AutomationSession = {
      id: conversationId,
      tenant_id: tenantId,
      automation_id: automation.id,
      conversation_id: conversationId,
      current_node: flow.startNode,
      variables: usePj ? { flow_kind: 'welcome_pj' } : {},
      status: 'active',
    };
    await saveAutomationSession(session);

    if (conversation.status === 'closed') {
      await this.db.from('conversations').update({ status: 'open' }).eq('id', conversationId);
    }

    const ctx: InboundContext = {
      tenantId,
      instanceId: conversation.instance_id as string,
      instanceName: instance.instance_name,
      conversationId,
      messageContent: '/boasvindas',
    };

    await this.runNode(ctx, session, flow, flow.startNode);

    await this.logExecution(automation.id, ctx, 'manual_trigger');

    return {
      conversation_id: conversationId,
      automation_id: automation.id,
      automation_name: automation.name,
      started_at_node: flow.startNode,
    };
  }

  async triggerCreditApprovalForConversation(tenantId: string, conversationId: string) {
    const { data: conversation } = await this.db
      .from('conversations')
      .select(
        'id, remote_jid, contact_name, contact_phone, status, is_group, instance_id, whatsapp_instances(instance_name, name, phone_number, integration_type, admin_only, settings)'
      )
      .eq('id', conversationId)
      .eq('tenant_id', tenantId)
      .single();

    if (!conversation) throw new Error('Conversa não encontrada');
    if (conversation.is_group) throw new Error('Comando não disponível em grupos');

    const instance = conversation.whatsapp_instances as {
      instance_name?: string;
      name?: string;
      phone_number?: string;
      integration_type?: string;
      admin_only?: boolean;
      settings?: Record<string, unknown>;
    } | null;
    if (!instance?.instance_name) throw new Error('Instância WhatsApp não encontrada');

    await this.ensureCloudReady(tenantId, {
      instance_name: instance.instance_name,
      integration_type: instance.integration_type,
      admin_only: instance.admin_only,
      settings: instance.settings,
    });

    const automation = await this.findCreditApprovalAutomation(tenantId);
    if (!automation) {
      throw new Error(
        'Automação de aprovação de crédito não encontrada. Abra Automações ou reinicie a API.'
      );
    }

    const approvalIsPj = isNexusAtendimentoInstance(instance);
    const approvalFlow: AutomationFlow = {
      startNode: CREDIT_APPROVAL_FLOW.startNode,
      nodes: {
        ...CREDIT_APPROVAL_FLOW.nodes,
        approval_congrats: {
          type: 'message',
          text: approvalIsPj ? CREDIT_APPROVAL_PJ_MESSAGE : CREDIT_APPROVAL_MESSAGE,
          next: 'await_approval_video',
        },
      },
    };

    // Mantém flow alinhado com o código
    await this.db
      .from('automations')
      .update({
        flow: CREDIT_APPROVAL_FLOW,
        description: CREDIT_APPROVAL_AUTOMATION.description,
        is_active: true,
      })
      .eq('id', automation.id);

    await deleteAutomationSession(conversationId);

    const nome = (conversation.contact_name as string)?.trim() || '';

    const session: AutomationSession = {
      id: conversationId,
      tenant_id: tenantId,
      automation_id: automation.id,
      conversation_id: conversationId,
      current_node: approvalFlow.startNode,
      variables: {
        cliente_tipo: 'aprovacao',
        ...(approvalIsPj ? { approval_variant: 'pj' } : {}),
        ...(nome ? { nome } : {}),
      },
      status: 'active',
    };
    await saveAutomationSession(session);

    // Garante que respostas (vídeo) continuem no fluxo
    await this.db
      .from('conversations')
      .update({ status: 'open' })
      .eq('id', conversationId);

    const ctx: InboundContext = {
      tenantId,
      instanceId: conversation.instance_id as string,
      instanceName: instance.instance_name,
      conversationId,
      messageContent: '/aprovacao',
    };

    await this.runNode(ctx, session, approvalFlow, approvalFlow.startNode);
    await this.logExecution(automation.id, ctx, 'manual_trigger');

    return {
      conversation_id: conversationId,
      automation_id: automation.id,
      automation_name: automation.name,
      started_at_node: CREDIT_APPROVAL_FLOW.startNode,
    };
  }

  async triggerCreditRejectionForConversation(tenantId: string, conversationId: string) {
    const { data: conversation } = await this.db
      .from('conversations')
      .select(
        'id, remote_jid, contact_name, contact_phone, status, is_group, instance_id, whatsapp_instances(instance_name, integration_type, admin_only, settings)'
      )
      .eq('id', conversationId)
      .eq('tenant_id', tenantId)
      .single();

    if (!conversation) throw new Error('Conversa não encontrada');
    if (conversation.is_group) throw new Error('Comando não disponível em grupos');

    const instance = conversation.whatsapp_instances as {
      instance_name?: string;
      integration_type?: string;
      admin_only?: boolean;
      settings?: Record<string, unknown>;
    } | null;
    if (!instance?.instance_name) throw new Error('Instância WhatsApp não encontrada');

    await this.ensureCloudReady(tenantId, {
      instance_name: instance.instance_name,
      integration_type: instance.integration_type,
      admin_only: instance.admin_only,
      settings: instance.settings,
    });

    const automation = await this.findCreditRejectionAutomation(tenantId);
    if (!automation) {
      throw new Error(
        'Automação de crédito reprovado não encontrada. Abra Automações ou reinicie a API.'
      );
    }

    await this.db
      .from('automations')
      .update({
        flow: CREDIT_REJECTION_FLOW,
        description: CREDIT_REJECTION_AUTOMATION.description,
        is_active: true,
      })
      .eq('id', automation.id);

    await deleteAutomationSession(conversationId);

    const nome = (conversation.contact_name as string)?.trim() || '';

    const session: AutomationSession = {
      id: conversationId,
      tenant_id: tenantId,
      automation_id: automation.id,
      conversation_id: conversationId,
      current_node: CREDIT_REJECTION_FLOW.startNode,
      variables: {
        cliente_tipo: 'reprovacao',
        ...(nome ? { nome } : {}),
      },
      status: 'active',
    };
    await saveAutomationSession(session);

    await this.db
      .from('conversations')
      .update({ status: 'open' })
      .eq('id', conversationId);

    const ctx: InboundContext = {
      tenantId,
      instanceId: conversation.instance_id as string,
      instanceName: instance.instance_name,
      conversationId,
      messageContent: '/reprovacao',
    };

    await this.runNode(ctx, session, CREDIT_REJECTION_FLOW, CREDIT_REJECTION_FLOW.startNode);
    await this.logExecution(automation.id, ctx, 'manual_trigger');

    try {
      const phone = await this.getConversationPhone(conversationId);
      await leadService.createRejectedLead(tenantId, {
        name: nome || 'Lead reprovado',
        phone,
        reason: 'Crédito reprovado na análise',
        conversationId,
        source: 'credito_reprovado',
      });
    } catch (err) {
      console.error('[Rejection] falha ao gravar lead reprovado:', err);
    }

    return {
      conversation_id: conversationId,
      automation_id: automation.id,
      automation_name: automation.name,
      started_at_node: CREDIT_REJECTION_FLOW.startNode,
    };
  }

  private async findCreditApprovalAutomation(tenantId: string) {
    const { data: rows } = await this.db
      .from('automations')
      .select('id, name, flow, is_active, trigger_config')
      .eq('tenant_id', tenantId)
      .eq('trigger_type', 'message_received');

    const byKind = (rows || []).find((r) => isCreditApprovalAutomation(r.trigger_config));
    if (byKind) return byKind;

    const { data: byName } = await this.db
      .from('automations')
      .select('id, name, flow, is_active, trigger_config')
      .eq('tenant_id', tenantId)
      .eq('trigger_type', 'message_received')
      .ilike('name', 'Aprovação de crédito%')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    return byName;
  }

  private async findCreditRejectionAutomation(tenantId: string) {
    const { data: rows } = await this.db
      .from('automations')
      .select('id, name, flow, is_active, trigger_config')
      .eq('tenant_id', tenantId)
      .eq('trigger_type', 'message_received');

    const byKind = (rows || []).find((r) => isCreditRejectionAutomation(r.trigger_config));
    if (byKind) return byKind;

    const { data: byName } = await this.db
      .from('automations')
      .select('id, name, flow, is_active, trigger_config')
      .eq('tenant_id', tenantId)
      .eq('trigger_type', 'message_received')
      .ilike('name', 'Crédito reprovado%')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    return byName;
  }

  private async ensureCloudReady(
    tenantId: string,
    instance: { instance_name: string; integration_type?: string; admin_only?: boolean; settings?: Record<string, unknown> }
  ) {
    const isCloud =
      getIntegrationType(instance) === 'whatsapp-cloud' ||
      instance.instance_name === config.whatsapp.cloud.instanceName;
    if (!isCloud) return;

    await whatsappInstanceService.ensureConfiguredCloudInstance(tenantId);
    await whatsappInstanceService.ensureCloudCredentialsSynced(instance.instance_name);

    const tokenHealth = await validateMetaAccessToken();
    if (!tokenHealth.ok) {
      throw new Error(tokenHealth.error || metaAuthErrorMessage());
    }
  }

  private async findWelcomeAutomation(tenantId: string, activeOnly = true, preferPj = false) {
    let query = this.db
      .from('automations')
      .select('id, name, flow, is_active, trigger_config')
      .eq('tenant_id', tenantId)
      .eq('trigger_type', 'message_received')
      .ilike('name', 'Boas-vindas%')
      .order('created_at', { ascending: true });

    if (activeOnly) {
      query = query.eq('is_active', true);
    }

    const { data: rows } = await query;
    const list = rows || [];
    const pj = list.find((row) => isWelcomePjAutomation(row.trigger_config));
    const pf = list.find((row) => !isWelcomePjAutomation(row.trigger_config));
    if (preferPj) return pj || null;
    if (pf) return pf;

    let fallbackQuery = this.db
      .from('automations')
      .select('id, name, flow, is_active, trigger_config')
      .eq('tenant_id', tenantId)
      .eq('trigger_type', 'message_received')
      .order('created_at', { ascending: true });

    if (activeOnly) {
      fallbackQuery = fallbackQuery.eq('is_active', true);
    }

    const { data: fallbackRows } = await fallbackQuery;
    const fallbacks = (fallbackRows || []).filter(
      (row) => !isWelcomePjAutomation(row.trigger_config) && !isCreditApprovalAutomation(row.trigger_config) && !isCreditRejectionAutomation(row.trigger_config)
    );
    return fallbacks[0] || null;
  }

  async handleInboundMessage(ctx: InboundContext): Promise<void> {
    let content = ctx.messageContent?.trim() || '';

    let session = await getAutomationSession(ctx.conversationId);
    // Cliente pode enviar vídeo sem legenda — aceita mídia vazia neste passo
    if (
      !content &&
      session?.status === 'active' &&
      session.current_node === 'await_approval_video'
    ) {
      content = '[vídeo]';
    }
    if (!content) return;

    const { data: conversation } = await this.db
      .from('conversations')
      .select('id, remote_jid, contact_name, contact_phone, status, assigned_to, is_group')
      .eq('id', ctx.conversationId)
      .eq('tenant_id', ctx.tenantId)
      .single();

    if (!conversation || conversation.is_group) return;

    // Cliente voltou a falar: reabre e segue o fluxo (não depende do CRM aberto).
    if (conversation.status === 'closed') {
      await this.db
        .from('conversations')
        .update({
          status: 'open',
          closed_at: null,
          closed_by: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', ctx.conversationId)
        .eq('tenant_id', ctx.tenantId);
      conversation.status = 'open';
    }

    // Pós-cobrança: se a sessão ficou em outra conversa (ex.: jid telefone vs Datacrazy), adota aqui
    if (!session || session.status !== 'active') {
      const adopted = await this.adoptPosCobrancaSession(ctx, conversation);
      if (adopted) session = adopted;
    }

    // Permite continuar sessão ativa mesmo se a conversa estiver pending
    if (conversation.status === 'pending' && session?.status !== 'active') return;

    if (session?.status === 'active' && session.variables.pix_chave && shouldApplyPixShortcut(session, content)) {
      await this.sendAutomationMessage(ctx, session.variables.pix_message);
      return;
    }

    if (!session || session.status !== 'active') {
      if (conversation.assigned_to) return;

      const automation = await this.findStartableAutomation(
        ctx.tenantId,
        ctx.conversationId,
        ctx.instanceId
      );
      if (!automation) return;

      const startPj = isWelcomePjAutomation(automation.trigger_config);
      session = {
        id: ctx.conversationId,
        tenant_id: ctx.tenantId,
        automation_id: automation.id,
        conversation_id: ctx.conversationId,
        current_node: (automation.flow as AutomationFlow).startNode,
        variables: startPj ? { flow_kind: 'welcome_pj' } : {},
        status: 'active',
      };
      await saveAutomationSession(session);
      const startFlow = startPj
        ? NEXUS_WELCOME_PJ_FLOW
        : (automation.flow as AutomationFlow);
      await this.runNode(ctx, session, startFlow, session.current_node);
      return;
    }

    const { data: automation } = await this.db
      .from('automations')
      .select('id, flow, is_active, trigger_config')
      .eq('id', session.automation_id)
      .eq('tenant_id', ctx.tenantId)
      .single();

    if (!automation?.is_active) return;

    let flow = automation.flow as AutomationFlow;
    // Garante nós novos do pós-cobrança (ex.: escolha de contrato) mesmo com flow antigo no DB
    if (
      session.variables.cliente_tipo === 'cobranca' ||
      session.current_node.startsWith('pos_') ||
      session.current_node.startsWith('await_pos_') ||
      session.current_node === 'await_cobranca_reply'
    ) {
      flow = {
        startNode: POS_COBRANCA_FLOW.startNode,
        nodes: { ...flow.nodes, ...POS_COBRANCA_FLOW.nodes },
      };
    }

    // Fluxo PJ exclusivo da conexão Nexus Atendimento
    if (
      isWelcomePjSession(session) ||
      isWelcomePjAutomation(automation.trigger_config) ||
      looksLikeWelcomePjNode(session.current_node)
    ) {
      flow = {
        startNode: NEXUS_WELCOME_PJ_FLOW.startNode,
        nodes: { ...flow.nodes, ...NEXUS_WELCOME_PJ_FLOW.nodes },
      };
    } else if (
      session.variables.cliente_tipo === 'novo' ||
      session.current_node === 'option_loan' ||
      session.current_node === 'ask_city' ||
      session.current_node === 'await_city' ||
      session.current_node === 'ask_profession' ||
      session.current_node === 'await_profession' ||
      session.current_node === 'ask_regime' ||
      session.current_node === 'await_regime' ||
      session.current_node === 'invalid_regime' ||
      session.current_node === 'ask_carteira' ||
      session.current_node === 'await_carteira' ||
      session.current_node === 'ask_cnpj_continuidade' ||
      session.current_node === 'ask_cnpj_obrigatorio' ||
      session.current_node === 'invalid_carteira' ||
      session.current_node === 'reject_blocked_income' ||
      session.current_node.startsWith('reject_') ||
      session.current_node.startsWith('loan_') ||
      session.current_node.startsWith('await_loan') ||
      session.current_node.startsWith('ask_docs') ||
      session.current_node.startsWith('await_docs') ||
      session.current_node.startsWith('docs_') ||
      session.current_node === 'invalid_loan_option' ||
      session.current_node === 'invalid_docs_confirm' ||
      session.current_node === 'invalid_docs_done' ||
      session.current_node === 'invalid_option' ||
      session.current_node === 'greeting_menu' ||
      session.current_node === 'await_option' ||
      session.current_node === 'await_name' ||
      session.current_node === 'ask_doc_type' ||
      session.current_node === 'await_doc_type'
    ) {
      flow = {
        startNode: NEXUS_WELCOME_FLOW.startNode,
        nodes: { ...flow.nodes, ...NEXUS_WELCOME_FLOW.nodes },
      };
    }

    // Fluxo de aprovação de crédito (manual)
    if (
      session.variables.cliente_tipo === 'aprovacao' ||
      session.current_node.startsWith('approval_') ||
      session.current_node === 'await_approval_video'
    ) {
      const approvalText =
        session.variables.approval_variant === 'pj'
          ? CREDIT_APPROVAL_PJ_MESSAGE
          : CREDIT_APPROVAL_MESSAGE;
      flow = {
        startNode: CREDIT_APPROVAL_FLOW.startNode,
        nodes: {
          ...flow.nodes,
          ...CREDIT_APPROVAL_FLOW.nodes,
          approval_congrats: {
            type: 'message',
            text: approvalText,
            next: 'await_approval_video',
          },
        },
      };
    }

    if (session.current_node === 'await_pos_loan_choice') {
      await this.processPosLoanChoice(ctx, session, flow, content);
      return;
    }

    const node = flow.nodes[session.current_node];
    if (!node) return;

    if (node.type === 'message' && node.next) {
      const nextNode = flow.nodes[node.next];
      if (nextNode && (nextNode.type === 'input' || nextNode.type === 'menu')) {
        const updated = await updateAutomationSession(ctx.conversationId, { current_node: node.next });
        if (updated) {
          await this.processInput(ctx, updated, flow, nextNode, content);
        }
        return;
      }
    }

    await this.processInput(ctx, session, flow, node, content);
  }

  private async findStartableAutomation(
    tenantId: string,
    conversationId: string,
    instanceId: string
  ) {
    const { count: inboundCount } = await this.db
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId)
      .eq('direction', 'inbound');

    const { count: outboundCount } = await this.db
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('conversation_id', conversationId)
      .eq('direction', 'outbound');

    // Nova conversa: poucas mensagens do cliente e ainda sem resposta da empresa
    // (funciona também com janela Meta aberta / histórico curto sincronizado)
    const isNewConversation =
      (inboundCount || 0) <= 3 && (outboundCount || 0) === 0;

    const { data: instance } = await this.db
      .from('whatsapp_instances')
      .select('id, name, instance_name, phone_number')
      .eq('id', instanceId)
      .maybeSingle();
    const atendimento = isNexusAtendimentoInstance(instance);

    const { data: automations } = await this.db
      .from('automations')
      .select('id, flow, trigger_config')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .eq('trigger_type', 'message_received')
      .order('created_at', { ascending: true });

    for (const automation of automations || []) {
      const config = automation.trigger_config as { scope?: string; kind?: string };
      // Pós-cobrança / aprovação só iniciam via kickoff manual — não competem com boas-vindas
      if (isPosCobrancaAutomation(config) || config?.kind === 'pos_cobranca') continue;
      if (isCreditApprovalAutomation(config) || config?.kind === 'credit_approval' || config?.scope === 'manual') continue;
      if (config?.scope === 'new_conversation' && !isNewConversation) continue;
      if (isWelcomePjAutomation(config)) {
        if (!atendimento) continue;
      } else if (atendimento) {
        // Nesta conexão só o fluxo PJ entra automaticamente
        continue;
      }
      return automation;
    }

    return null;
  }

  /**
   * Após enviar cobrança: prepara sessão para quando o cliente responder.
   */
  async startPosCobrancaSession(params: {
    tenantId: string;
    conversationId: string;
    phone: string;
    clientName: string;
    company?: string;
    companyId?: string;
    loanId?: string;
    clientCpf?: string | null;
    dueDate?: string;
    capital?: number;
    interest?: number;
    pixKey?: string;
    pixHolder?: string;
    pixBank?: string;
  }): Promise<void> {
    const { data: automation } = await this.db
      .from('automations')
      .select('id, flow, is_active, trigger_config')
      .eq('tenant_id', params.tenantId)
      .eq('trigger_type', 'message_received')
      .eq('is_active', true);

    const posRow = (automation || []).find((row) => isPosCobrancaAutomation(row.trigger_config));
    if (!posRow) return;

    // Mantém flow do pós-cobrança alinhado com o código (lista de contratos etc.)
    await this.db
      .from('automations')
      .update({
        flow: POS_COBRANCA_FLOW,
        name: 'Pós-cobrança — menu de atendimento',
      })
      .eq('id', posRow.id);

    let lookup: ClientLookupResult = { found: false };
    if (params.clientCpf) {
      lookup = await lookupClientByCpf(params.clientCpf, params.phone);
    }
    if (!lookup.found) {
      lookup = await lookupClientByPhone(params.phone, params.companyId);
    }

    const variables: Record<string, string> = {
      nome: params.clientName || 'Cliente',
      empresa: params.company || '',
      loan_id: params.loanId || '',
      cobranca_enviada_em: new Date().toISOString(),
      flow_kind: 'pos_cobranca',
      contact_phone: String(params.phone || '').replace(/\D/g, ''),
      data_vencimento: params.dueDate ? formatDateBr(params.dueDate) : '',
      ...(params.clientCpf ? { cpf: String(params.clientCpf).replace(/\D/g, '') } : {}),
    };

    if (lookup.found) {
      Object.assign(variables, lookupToPosVariables(lookup));
    } else {
      const capital = Number(params.capital || 0);
      const interest = Number(params.interest || 0);
      const quitacao = capital + interest;
      const pixKey = (params.pixKey || '').trim();
      variables.valor_quitacao = formatCurrencyBr(quitacao);
      variables.valor_aluguel = formatCurrencyBr(interest);
      variables.pix_chave = pixKey;
      variables.pix_titular = params.pixHolder || '';
      variables.pix_banco = params.pixBank || '';
      variables.pos_pix_message = buildPosCobrancaPixValuesMessage({
        quitacao,
        aluguel: interest,
        pixKey,
      });
      variables.pix_message = pixKey
        ? `💳 *Chave PIX*\n\n* Chave: ${pixKey}\n\nEnvie o comprovante após o pagamento.`
        : '';
    }

    const flow = (posRow.flow || {}) as AutomationFlow;
    const startNode = flow.startNode || 'await_cobranca_reply';

    await saveAutomationSession({
      id: params.conversationId,
      tenant_id: params.tenantId,
      automation_id: posRow.id,
      conversation_id: params.conversationId,
      current_node: startNode,
      variables,
      status: 'active',
    });

    // Indexa por telefone para funcionar em qualquer conexão do Nexus 2.0
    await indexPosCobrancaSessionByPhone(
      params.tenantId,
      params.phone,
      params.conversationId
    );
  }

  /**
   * Quando o cliente responde em outra conversa/conexão do mesmo número,
   * migra a sessão pós-cobrança para a conversa atual.
   */
  private async adoptPosCobrancaSession(
    ctx: InboundContext,
    conversation: {
      contact_phone?: string | null;
      remote_jid?: string | null;
    }
  ): Promise<AutomationSession | null> {
    const phone = normalizePhone(conversation.contact_phone || conversation.remote_jid || '');
    if (!phone || phone.length < 10) return null;

    const indexedConversationId = await findPosCobrancaConversationByPhone(ctx.tenantId, phone);
    if (!indexedConversationId || indexedConversationId === ctx.conversationId) return null;

    const remoteSession = await getAutomationSession(indexedConversationId);
    if (!remoteSession || remoteSession.status !== 'active') return null;
    if (
      remoteSession.variables.flow_kind !== 'pos_cobranca' &&
      !remoteSession.variables.cobranca_enviada_em
    ) {
      return null;
    }

    await deleteAutomationSession(indexedConversationId);

    const migrated: AutomationSession = {
      ...remoteSession,
      id: ctx.conversationId,
      conversation_id: ctx.conversationId,
      variables: {
        ...remoteSession.variables,
        flow_kind: 'pos_cobranca',
        contact_phone: phone,
      },
    };
    await saveAutomationSession(migrated);
    await indexPosCobrancaSessionByPhone(ctx.tenantId, phone, ctx.conversationId);
    return migrated;
  }

  private async processPosPaymentCheck(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow
  ) {
    const phone = await this.getConversationPhone(ctx.conversationId);
    let loanId = (session.variables.pos_selected_loan_id || '').trim();

    // Sem contrato escolhido: se houver mais de um empréstimo aberto, pedir escolha
    if (!loanId) {
      const openList = await listOpenLoansForPosCheck({
        phone,
        cpf: session.variables.cpf || undefined,
        preferredCompanyId: session.variables.loan_company_id || undefined,
      });

      if (!openList.found && !session.variables.cpf) {
        const updated = await updateAutomationSession(ctx.conversationId, {
          current_node: 'pos_ask_cpf',
        });
        if (updated) await this.runNode(ctx, updated, flow, 'pos_ask_cpf');
        return;
      }

      if (!openList.found || openList.loans.length === 0) {
        await this.sendAutomationMessage(
          ctx,
          session.variables.cpf
            ? 'Não encontramos seu contrato com o CPF informado. Verifique os dados ou escolha Atendimento.'
            : 'Não encontramos contratos em aberto para este número. Envie o *CPF* ou escolha Atendimento.'
        );
        const updated = await updateAutomationSession(ctx.conversationId, {
          current_node: session.variables.cpf ? 'await_pos_followup' : 'pos_ask_cpf',
        });
        if (updated) {
          await this.runNode(
            ctx,
            updated,
            flow,
            session.variables.cpf ? 'pos_invalid_option' : 'pos_ask_cpf'
          );
        }
        return;
      }

      if (openList.loans.length > 1) {
        const listMessage = buildPosLoanListMessage(openList.loans);
        const variables = {
          ...session.variables,
          nome: openList.clientName || session.variables.nome || 'Cliente',
          cpf: openList.clientCpf || session.variables.cpf || '',
          loan_company_id: openList.companyId,
          empresa: openList.brand,
          pos_loan_ids: JSON.stringify(openList.loans.map((l) => l.loanId)),
          pos_loan_list_message: listMessage,
          pos_selected_loan_id: '',
        };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: 'await_pos_loan_choice',
        });
        if (!updated) return;
        await this.sendAutomationMessage(ctx, listMessage);
        return;
      }

      loanId = openList.loans[0].loanId;
    }

    // Busca payments + due_date do contrato escolhido
    const lookup = await lookupForPosPaymentCheck({
      phone,
      cpf: session.variables.cpf || undefined,
      preferredCompanyId: session.variables.loan_company_id || undefined,
      loanId,
    });

    if (!lookup.found && !session.variables.cpf) {
      const updated = await updateAutomationSession(ctx.conversationId, {
        current_node: 'pos_ask_cpf',
      });
      if (updated) await this.runNode(ctx, updated, flow, 'pos_ask_cpf');
      return;
    }

    if (!lookup.found) {
      await this.sendAutomationMessage(
        ctx,
        'Não encontramos seu contrato com o CPF informado. Verifique os dados ou escolha Atendimento.'
      );
      const updated = await updateAutomationSession(ctx.conversationId, {
        current_node: 'await_pos_followup',
      });
      if (updated) await this.runNode(ctx, updated, flow, 'pos_invalid_option');
      return;
    }

    const vars: Record<string, string> = {
      ...session.variables,
      ...lookupToPosVariables(lookup),
      pos_selected_loan_id: lookup.loanId,
      loan_id: lookup.loanId,
    };
    const sentAt = session.variables.cobranca_enviada_em;
    const lastAt = lookup.lastPaymentAt;
    const today = todayBrazil();
    const lastBrazil = lastAt ? isoToBrazilDate(lastAt) : '';
    const dueRenewed = Boolean(lookup.dueDate && lookup.dueDate > today);
    const paymentFound = Boolean(
      (lastAt &&
        ((sentAt && lastAt >= sentAt) ||
          lastBrazil >= today ||
          Number(lookup.interest) <= 0.01)) ||
        (dueRenewed && lastAt)
    );

    if (paymentFound && lastBrazil) {
      vars.data_pagamento = formatDateBr(lastBrazil);
    }
    if (lookup.dueDate) {
      vars.data_vencimento = formatDateBr(lookup.dueDate);
    }

    const nextNode = paymentFound ? 'pos_payment_found' : 'pos_payment_not_found';
    const updated = await updateAutomationSession(ctx.conversationId, {
      variables: vars,
      current_node: nextNode,
    });
    if (!updated) return;
    await this.runNode(ctx, updated, flow, nextNode);
  }

  private async processPosLoanChoice(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    content: string
  ) {
    const digits = content.trim().replace(/[^\d]/g, '');
    const index = Number(digits) - 1;
    let loanIds: string[] = [];
    try {
      loanIds = JSON.parse(session.variables.pos_loan_ids || '[]') as string[];
    } catch {
      loanIds = [];
    }

    if (!digits || Number.isNaN(index) || index < 0 || index >= loanIds.length) {
      await this.sendAutomationMessage(
        ctx,
        `❌ Opção inválida. Digite o número do contrato (1 a ${Math.max(loanIds.length, 1)}).`
      );
      if (session.variables.pos_loan_list_message) {
        await this.sendAutomationMessage(ctx, session.variables.pos_loan_list_message);
      }
      await updateAutomationSession(ctx.conversationId, {
        current_node: 'await_pos_loan_choice',
      });
      return;
    }

    const selectedId = loanIds[index];
    const updated = await updateAutomationSession(ctx.conversationId, {
      variables: {
        ...session.variables,
        opcao_contrato: String(index + 1),
        pos_selected_loan_id: selectedId,
        loan_id: selectedId,
      },
      current_node: 'pos_check_payment',
    });
    if (!updated) return;
    await this.processPosPaymentCheck(ctx, updated, flow);
  }

  private async getConversationPhone(conversationId: string): Promise<string> {
    const { data } = await this.db
      .from('conversations')
      .select('contact_phone, remote_jid')
      .eq('id', conversationId)
      .single();
    return normalizePhone(data?.contact_phone || data?.remote_jid);
  }

  private async processCpfInput(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    content: string
  ) {
    const cpfDigits = normalizeCpf(content);
    if (!isValidCpfDigits(cpfDigits)) {
      await this.sendAutomationMessage(
        ctx,
        '❌ CPF inválido. Por favor, envie os *11 dígitos* do CPF (somente números).'
      );
      await updateAutomationSession(ctx.conversationId, {
        current_node: session.current_node === 'await_pos_cpf' ? 'await_pos_cpf' : 'await_cpf',
      });
      return;
    }

    await applyConversationClientCpf(
      ctx.tenantId,
      ctx.conversationId,
      cpfDigits,
      session.variables.nome
    );

    const phone = await this.getConversationPhone(ctx.conversationId);
    const lookup = await lookupClientByCpf(cpfDigits, phone);

    // Fluxo pós-cobrança: após CPF, verifica pagamento
    if (session.current_node === 'await_pos_cpf' || session.variables.cliente_tipo === 'cobranca') {
      const variables = {
        ...session.variables,
        cpf: cpfDigits,
        ...(lookup.found ? lookupToPosVariables(lookup) : {}),
      };
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables,
        current_node: 'pos_check_payment',
      });
      if (!updated) return;
      await this.processPosPaymentCheck(ctx, updated, flow);
      return;
    }

    if (lookup.found) {
      const variables = { ...session.variables, cpf: cpfDigits, ...lookupToVariables(lookup) };
      const nextNode = lookup.isOverdue ? 'existing_overdue' : 'existing_active';
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables,
        current_node: nextNode,
      });
      if (!updated) return;
      await this.runNode(ctx, updated, flow, nextNode);
      return;
    }

    const variables = { ...session.variables, cpf: cpfDigits, cliente_tipo: 'novo' };
    const updated = await updateAutomationSession(ctx.conversationId, {
      variables,
      current_node: 'ask_profession',
    });
    if (!updated) return;
    await this.runNode(ctx, updated, flow, 'ask_profession');
  }

  private async processCnpjInput(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    content: string
  ) {
    const trimmed = content.trim();
    const noCnpj =
      trimmed === '0' ||
      /^(nao|não|n|sem cnpj|nao tenho|não tenho)$/i.test(trimmed);

    // Compatibilidade: sessões antigas sem registro e opção 4
    if (
      !isWelcomePjSession(session) &&
      noCnpj &&
      (session.variables.carteira_assinada === '3' || session.variables.carteira_assinada === '4')
    ) {
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables: { ...session.variables, sem_cnpj: 'true' },
        current_node: 'reject_no_income',
      });
      if (!updated) return;
      await this.saveRejectedWelcomeLead(ctx, updated, 'Sem registro CLT vigente e sem CNPJ');
      await this.runNode(ctx, updated, flow, 'reject_no_income');
      return;
    }

    if (!isWelcomePjSession(session) && noCnpj) {
      await this.sendAutomationMessage(
        ctx,
        '❌ CNPJ inválido. Por favor, envie os *14 dígitos* do CNPJ (somente números).'
      );
      await updateAutomationSession(ctx.conversationId, {
        current_node: 'await_cnpj',
      });
      return;
    }

    const cnpjDigits = sanitizeCnpj(content);
    if (!cnpjDigits) {
      await this.sendAutomationMessage(
        ctx,
        '❌ CNPJ inválido. Por favor, envie os *14 dígitos* do CNPJ (somente números).'
      );
      await updateAutomationSession(ctx.conversationId, {
        current_node: 'await_cnpj',
      });
      return;
    }

    if (isWelcomePjSession(session)) {
      await applyConversationClientCnpj(
        ctx.tenantId,
        ctx.conversationId,
        cnpjDigits,
        session.variables.nome
      );

      const variables = {
        ...session.variables,
        cnpj: cnpjDigits,
        tipo_documento: '2',
        cliente_tipo: 'novo',
        flow_kind: 'welcome_pj',
      };
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables,
        current_node: 'ask_atividade',
      });
      if (!updated) return;
      await this.runNode(ctx, updated, flow, 'ask_atividade');
      return;
    }

    // PF: CNPJ só para análise — cliente permanece cadastrado pelo CPF
    const variables = {
      ...session.variables,
      cnpj: cnpjDigits,
      regime_trabalho: session.variables.regime_trabalho || '2',
      regime_trabalho_label: session.variables.regime_trabalho_label || 'CNPJ ativo',
      cliente_tipo: session.variables.cliente_tipo || 'novo',
      ...defaultWelcomeDocVariables({
        publicEmployee: session.variables.funcionario_publico === 'true',
        cnpjRegime: true,
      }),
    };
    const updated = await updateAutomationSession(ctx.conversationId, {
      variables,
      current_node: 'greeting_menu',
    });
    if (!updated) return;
    await this.runNode(ctx, updated, flow, 'greeting_menu');
  }

  private resolveExistingMenuTarget(choice: string, isOverdue: boolean): string | null {
    if (isOverdue) return null;

    if (choice === '1') return 'existing_option_pix';
    if (choice === '2' || choice === '3') return 'existing_option_handoff';
    return null;
  }

  private async saveConversationClientEmail(ctx: InboundContext, email: string) {
    try {
      const { data: conversation } = await this.db
        .from('conversations')
        .select('client_id')
        .eq('id', ctx.conversationId)
        .eq('tenant_id', ctx.tenantId)
        .maybeSingle();
      if (!conversation?.client_id) return;
      await this.db
        .from('clients')
        .update({ email, updated_at: new Date().toISOString() })
        .eq('id', conversation.client_id)
        .eq('tenant_id', ctx.tenantId);
    } catch (err) {
      console.warn('[Welcome PJ] falha ao gravar e-mail:', err);
    }
  }

  private async saveRejectedWelcomeLead(
    ctx: InboundContext,
    session: AutomationSession,
    reason: string
  ) {
    try {
      const phone = await this.getConversationPhone(ctx.conversationId);
      await leadService.createRejectedLead(ctx.tenantId, {
        name: session.variables.nome || 'Lead reprovado',
        phone,
        cpf: session.variables.cpf || null,
        cnpj: session.variables.cnpj || null,
        city: session.variables.cidade || null,
        profession: session.variables.profissao || session.variables.atividade || null,
        carteira: session.variables.carteira_assinada_label || session.variables.carteira_assinada || session.variables.tempo_cnpj_label || null,
        reason,
        conversationId: ctx.conversationId,
        source: isWelcomePjSession(session) ? 'automacao_boas_vindas_pj' : 'automacao_boas_vindas',
      });
    } catch (err) {
      console.error('[Welcome] falha ao gravar lead reprovado:', err);
    }
  }

  /**
   * Agrupa mensagens rápidas só quando a resposta ainda não está clara
   * (saudação, pergunta, nome incompleto). Respostas válidas seguem na hora.
   */
  private async resolveWelcomeFreeText(
    conversationId: string,
    field: 'nome' | 'cidade' | 'profissao' | 'atividade',
    content: string
  ): Promise<string | null> {
    const trimmed = content.trim();
    if (!trimmed) return trimmed;

    if (field === 'nome' && interpretWelcomeName(trimmed).ok) return trimmed;
    if (field === 'profissao' && interpretWelcomeProfession(trimmed).ok) return trimmed;
    if (field === 'atividade' && interpretWelcomeActivity(trimmed).ok) return trimmed;
    if (field === 'cidade' && (matchWelcomeCity(trimmed) || matchFrancaCity(trimmed))) return trimmed;

    return coalesceRapidInput(conversationId, field, trimmed, 1400);
  }

  private async processWelcomeNameInput(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    content: string,
    nextNode: string
  ) {
    const merged = await this.resolveWelcomeFreeText(ctx.conversationId, 'nome', content);
    if (merged == null) return;

    const parsed = interpretWelcomeName(merged);
    if (!parsed.ok) {
      await this.sendAutomationMessage(ctx, parsed.hint);
      await updateAutomationSession(ctx.conversationId, {
        current_node: 'await_name',
      });
      return;
    }

    const variables = { ...session.variables, nome: parsed.value };
    const updated = await updateAutomationSession(ctx.conversationId, {
      variables,
      current_node: nextNode,
    });
    if (!updated) return;

    await applyConversationContactName(ctx.tenantId, ctx.conversationId, parsed.value);
    await this.runNode(ctx, updated, flow, nextNode);
  }

  private async processWelcomeProfessionInput(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    content: string,
    nextNode: string
  ) {
    const merged = await this.resolveWelcomeFreeText(ctx.conversationId, 'profissao', content);
    if (merged == null) return;

    const parsed = interpretWelcomeProfession(merged);
    if (!parsed.ok) {
      await this.sendAutomationMessage(ctx, parsed.hint);
      await updateAutomationSession(ctx.conversationId, {
        current_node: 'await_profession',
      });
      return;
    }

    if (isBlockedWelcomeProfession(parsed.value)) {
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables: { ...session.variables, profissao: parsed.value },
        current_node: 'reject_blocked_income',
      });
      if (!updated) return;
      await this.saveRejectedWelcomeLead(
        ctx,
        updated,
        `Profissão não elegível (${parsed.value})`
      );
      await this.runNode(ctx, updated, flow, 'reject_blocked_income');
      return;
    }

    const publicEmployee = isPublicEmployeeProfession(parsed.value);
    const variables = {
      ...session.variables,
      profissao: parsed.value,
      funcionario_publico: publicEmployee ? 'true' : 'false',
      ...defaultWelcomeDocVariables({ publicEmployee }),
    };
    const updated = await updateAutomationSession(ctx.conversationId, {
      variables,
      current_node: nextNode,
    });
    if (!updated) return;
    await this.runNode(ctx, updated, flow, nextNode);
  }

  private async processWelcomeCityInput(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    content: string,
    nextNode: string
  ) {
    const merged = await this.resolveWelcomeFreeText(ctx.conversationId, 'cidade', content);
    if (merged == null) return;

    const francaOnly = isWelcomePjSession(session);
    const matched = francaOnly ? matchFrancaCity(merged) : matchWelcomeCity(merged);
    if (matched) {
      const variables = {
        ...session.variables,
        cidade: matched,
        cidade_informada: merged.trim(),
      };
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables,
        current_node: nextNode,
      });
      if (!updated) return;
      await this.runNode(ctx, updated, flow, nextNode);
      return;
    }

    // Saudação / pergunta / texto fora de contexto → pede a cidade de novo (não reprova)
    if (!isLikelyCityAnswer(merged)) {
      const retry = interpretWelcomeCityAttempt(merged);
      await this.sendAutomationMessage(
        ctx,
        retry.ok
          ? francaOnly
            ? `Para continuar, informe a *cidade* da empresa.\nAtendemos *Franca e região*:\n${NEXUS_PJ_CITIES_LABEL}.`
            : 'Para continuar, informe a *cidade* onde você mora.\nEx.: Franca, Santos, Imperatriz…'
          : francaOnly
            ? `Para continuar, informe a *cidade* da empresa.\nAtendemos *Franca e região*:\n${NEXUS_PJ_CITIES_LABEL}.`
            : retry.hint
      );
      await updateAutomationSession(ctx.conversationId, {
        current_node: 'await_city',
      });
      return;
    }

    const attempt = interpretWelcomeCityAttempt(merged);
    const cityLabel = attempt.ok ? attempt.value : merged.trim();
    const variables = {
      ...session.variables,
      cidade: cityLabel,
      cidade_reprovada: 'true',
    };
    const updated = await updateAutomationSession(ctx.conversationId, {
      variables,
      current_node: 'reject_city',
    });
    if (!updated) return;
    await this.saveRejectedWelcomeLead(
      ctx,
      updated,
      `Cidade fora da área de atendimento (${cityLabel || 'não informada'})`
    );
    await this.runNode(ctx, updated, flow, 'reject_city');
  }

  private async processInput(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    node: AutomationFlowNode,
    content: string
  ) {
    if (node.type === 'input') {
      if (isCpfVariable(node.variable)) {
        await this.processCpfInput(ctx, session, flow, content);
        return;
      }

      if (isCnpjVariable(node.variable)) {
        await this.processCnpjInput(ctx, session, flow, content);
        return;
      }

      if (node.variable === 'emergency_contact_name') {
        const name = sanitizePersonName(content);
        if (!name) {
          await this.sendAutomationMessage(
            ctx,
            '❌ Nome inválido. Informe o *nome completo* do contato de emergência.'
          );
          await updateAutomationSession(ctx.conversationId, {
            current_node: 'await_emergency_name',
          });
          return;
        }
        await applyConversationEmergencyContact(ctx.tenantId, ctx.conversationId, {
          emergency_contact_name: name,
        });
        const variables = { ...session.variables, emergency_contact_name: name };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: node.next,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, node.next);
        return;
      }

      if (node.variable === 'emergency_contact_phone') {
        const phone = sanitizeEmergencyPhone(content);
        if (!phone) {
          await this.sendAutomationMessage(
            ctx,
            '❌ Telefone inválido. Envie o telefone com DDD (somente números, 10 ou 11 dígitos).'
          );
          await updateAutomationSession(ctx.conversationId, {
            current_node: 'await_emergency_phone',
          });
          return;
        }
        await applyConversationEmergencyContact(ctx.tenantId, ctx.conversationId, {
          emergency_contact_phone: phone,
        });
        const variables = { ...session.variables, emergency_contact_phone: phone };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: node.next,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, node.next);
        return;
      }

      if (node.variable === 'opcao_contrato' || session.current_node === 'await_pos_loan_choice') {
        await this.processPosLoanChoice(ctx, session, flow, content);
        return;
      }

      if (node.variable === 'cidade' || session.current_node === 'await_city') {
        await this.processWelcomeCityInput(ctx, session, flow, content, node.next);
        return;
      }

      if (isNameVariable(node.variable) || session.current_node === 'await_name') {
        await this.processWelcomeNameInput(ctx, session, flow, content, node.next);
        return;
      }

      if (node.variable === 'profissao' || session.current_node === 'await_profession') {
        await this.processWelcomeProfessionInput(ctx, session, flow, content, node.next);
        return;
      }

      if (node.variable === 'atividade' || session.current_node === 'await_atividade') {
        const merged = await this.resolveWelcomeFreeText(ctx.conversationId, 'atividade', content);
        if (merged == null) return;
        const parsed = interpretWelcomeActivity(merged);
        if (!parsed.ok) {
          await this.sendAutomationMessage(ctx, parsed.hint);
          await updateAutomationSession(ctx.conversationId, { current_node: 'await_atividade' });
          return;
        }
        const variables = { ...session.variables, atividade: parsed.value };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: node.next,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, node.next);
        return;
      }

      if (node.variable === 'email' || session.current_node === 'await_email') {
        const parsed = interpretWelcomeEmail(content);
        if (!parsed.ok) {
          await this.sendAutomationMessage(ctx, parsed.hint);
          await updateAutomationSession(ctx.conversationId, { current_node: 'await_email' });
          return;
        }
        const variables = { ...session.variables, email: parsed.value };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: node.next,
        });
        if (!updated) return;
        if (updated.variables.email) {
          await this.saveConversationClientEmail(ctx, parsed.value);
        }
        await this.runNode(ctx, updated, flow, node.next);
        return;
      }

      if (node.variable === 'endereco_empresa' || session.current_node === 'await_company_address') {
        const parsed = interpretWelcomeAddress(content);
        if (!parsed.ok) {
          await this.sendAutomationMessage(ctx, parsed.hint);
          await updateAutomationSession(ctx.conversationId, {
            current_node: 'await_company_address',
          });
          return;
        }
        const variables = { ...session.variables, endereco_empresa: parsed.value };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: node.next,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, node.next);
        return;
      }

      if (node.variable === 'telefone_empresa' || session.current_node === 'await_company_phone') {
        const phone = sanitizeEmergencyPhone(content);
        if (!phone) {
          await this.sendAutomationMessage(
            ctx,
            '❌ Telefone inválido. Envie o telefone da empresa com DDD (10 ou 11 dígitos).'
          );
          await updateAutomationSession(ctx.conversationId, {
            current_node: 'await_company_phone',
          });
          return;
        }
        const variables = { ...session.variables, telefone_empresa: phone };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: node.next,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, node.next);
        return;
      }

      if (node.variable === 'avalista_name' || session.current_node === 'await_avalista_name') {
        const name = content.trim().replace(/\s+/g, ' ');
        if (!name || name.length < 3) {
          await this.sendAutomationMessage(
            ctx,
            '❌ Informe o *nome completo* do avalista (ou a *razão social*, se for PJ).'
          );
          await updateAutomationSession(ctx.conversationId, {
            current_node: 'await_avalista_name',
          });
          return;
        }
        const variables = { ...session.variables, avalista_name: name };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: node.next,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, node.next);
        return;
      }

      if (node.variable === 'avalista_documento' || session.current_node === 'await_avalista_doc') {
        const isPjAvalista = session.variables.avalista_tipo === '2';
        if (isPjAvalista) {
          const cnpj = sanitizeCnpj(content);
          if (!cnpj) {
            await this.sendAutomationMessage(
              ctx,
              '❌ CNPJ inválido. Envie os *14 dígitos* do CNPJ do avalista.'
            );
            await updateAutomationSession(ctx.conversationId, {
              current_node: 'await_avalista_doc',
            });
            return;
          }
          const variables = { ...session.variables, avalista_documento: cnpj };
          const updated = await updateAutomationSession(ctx.conversationId, {
            variables,
            current_node: node.next,
          });
          if (!updated) return;
          await this.runNode(ctx, updated, flow, node.next);
          return;
        }
        const cpf = sanitizeCpf(content);
        if (!cpf) {
          await this.sendAutomationMessage(
            ctx,
            '❌ CPF inválido. Envie os *11 dígitos* do CPF do avalista.'
          );
          await updateAutomationSession(ctx.conversationId, {
            current_node: 'await_avalista_doc',
          });
          return;
        }
        const variables = { ...session.variables, avalista_documento: cpf };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: node.next,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, node.next);
        return;
      }

      if (node.variable === 'avalista_phone' || session.current_node === 'await_avalista_phone') {
        const phone = sanitizeEmergencyPhone(content);
        if (!phone) {
          await this.sendAutomationMessage(
            ctx,
            '❌ Telefone inválido. Envie o telefone do avalista com DDD (10 ou 11 dígitos).'
          );
          await updateAutomationSession(ctx.conversationId, {
            current_node: 'await_avalista_phone',
          });
          return;
        }
        const variables = { ...session.variables, avalista_phone: phone };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: node.next,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, node.next);
        return;
      }

      const variables = { ...session.variables, [node.variable]: content };
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables,
        current_node: node.next,
      });
      if (!updated) return;

      await this.runNode(ctx, updated, flow, node.next);
      return;
    }

    if (node.type === 'menu') {
      const choice = normalizeMenuChoice(content);

      // Enquanto aguarda confirmação de documentos, ignore mídias/textos que não sejam opção
      // (cliente envia RG, comprovantes etc. sem disparar "opção inválida")
      if (node.variable === 'docs_enviados' && !node.options[choice]) {
        await updateAutomationSession(ctx.conversationId, {
          current_node: session.current_node,
        });
        return;
      }

      if (node.variable === 'tempo_cnpj') {
        const nextNode = node.options[choice];
        if (!nextNode) {
          await this.runNode(ctx, session, flow, node.invalidNode);
          return;
        }
        const labels: Record<string, string> = {
          '1': 'Menos de 6 meses',
          '2': '6 meses ou mais',
        };
        const variables = {
          ...session.variables,
          tempo_cnpj: choice,
          tempo_cnpj_label: labels[choice] || choice,
        };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: nextNode,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, nextNode);
        return;
      }

      if (node.variable === 'media_fatura') {
        const nextNode = node.options[choice];
        if (!nextNode) {
          await this.runNode(ctx, session, flow, node.invalidNode);
          return;
        }
        const labels: Record<string, string> = {
          '1': 'R$ 0 a R$ 10 mil',
          '2': 'R$ 10 mil a R$ 60 mil',
          '3': 'Acima de R$ 60 mil',
        };
        const variables = {
          ...session.variables,
          media_fatura: choice,
          media_fatura_label: labels[choice] || choice,
        };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: nextNode,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, nextNode);
        return;
      }

      if (node.variable === 'opcao_credito' && isWelcomePjSession(session)) {
        const nextNode = node.options[choice];
        if (!nextNode) {
          await this.runNode(ctx, session, flow, node.invalidNode);
          return;
        }
        const labels: Record<string, string> = {
          '1': 'R$ 500 sem avalista',
          '2': 'R$ 1.000 sem avalista',
          '3': 'R$ 2.000 com avalista',
        };
        const variables = {
          ...session.variables,
          opcao_credito: choice,
          opcao_credito_label: labels[choice] || choice,
        };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: nextNode,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, nextNode);
        return;
      }

      if (node.variable === 'avalista_tipo') {
        const nextNode = node.options[choice];
        if (!nextNode) {
          await this.runNode(ctx, session, flow, node.invalidNode);
          return;
        }
        const labels: Record<string, string> = {
          '1': 'Pessoa física',
          '2': 'Pessoa jurídica',
        };
        const docPrompt =
          choice === '2'
            ? 'Informe o *CNPJ* do avalista (somente números).'
            : 'Informe o *CPF* do avalista (somente números).';
        const variables = {
          ...session.variables,
          avalista_tipo: choice,
          avalista_tipo_label: labels[choice] || choice,
          avalista_doc_prompt: docPrompt,
        };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: nextNode,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, nextNode);
        return;
      }

      if (node.variable === 'regime_trabalho') {
        if (choice === '4') {
          const updatedReject = await updateAutomationSession(ctx.conversationId, {
            variables: {
              ...session.variables,
              regime_trabalho: '4',
              regime_trabalho_label: 'Autônomo sem CNPJ',
            },
            current_node: 'reject_no_income',
          });
          if (!updatedReject) return;
          await this.saveRejectedWelcomeLead(ctx, updatedReject, 'Autônomo sem CNPJ');
          await this.runNode(ctx, updatedReject, flow, 'reject_no_income');
          return;
        }

        const nextNode = node.options[choice];
        if (!nextNode) {
          await this.runNode(ctx, session, flow, node.invalidNode);
          return;
        }
        const labels: Record<string, string> = {
          '1': 'CLT',
          '2': 'CNPJ ativo',
          '3': 'Funcionário Público',
        };
        let target = nextNode;
        const publicEmployee =
          choice === '3' || session.variables.funcionario_publico === 'true';
        if (choice === '1' && publicEmployee) {
          target = 'greeting_menu';
        }
        if (choice === '3') {
          target = 'greeting_menu';
        }
        const variables = {
          ...session.variables,
          regime_trabalho: choice,
          regime_trabalho_label: labels[choice] || choice,
          ...(choice === '3' ? { funcionario_publico: 'true' } : {}),
          ...(choice === '1' || choice === '3'
            ? defaultWelcomeDocVariables({
                publicEmployee,
              })
            : defaultWelcomeDocVariables({
                publicEmployee,
                cnpjRegime: true,
              })),
        };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: target,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, target);
        return;
      }

      if (node.variable === 'carteira_assinada') {
        const nextNode = node.options[choice];
        if (!nextNode) {
          await this.runNode(ctx, session, flow, node.invalidNode);
          return;
        }
        const labels: Record<string, string> = {
          '1': 'Menos de 6 meses de registro vigente',
          '2': '6 meses ou mais de registro vigente',
          '3': 'Não possui registro no momento',
          '4': 'Continuidade com CNPJ ativo',
        };
        let target = nextNode;
        // Compatibilidade com sessões antigas (opções 3/4 + CNPJ informado)
        if (
          (choice === '3' || choice === '4') &&
          Boolean(session.variables.cnpj?.trim())
        ) {
          target = 'greeting_menu';
        }
        if (choice === '3' && target === 'reject_no_income') {
          const updatedReject = await updateAutomationSession(ctx.conversationId, {
            variables: {
              ...session.variables,
              carteira_assinada: choice,
              carteira_assinada_label: labels[choice] || choice,
            },
            current_node: target,
          });
          if (!updatedReject) return;
          await this.saveRejectedWelcomeLead(
            ctx,
            updatedReject,
            'Sem registro CLT vigente'
          );
          await this.runNode(ctx, updatedReject, flow, target);
          return;
        }
        const variables = {
          ...session.variables,
          carteira_assinada: choice,
          carteira_assinada_label: labels[choice] || choice,
          ...defaultWelcomeDocVariables({
            publicEmployee: session.variables.funcionario_publico === 'true',
          }),
        };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: target,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, target);
        return;
      }

      if (node.variable === 'opcao_existente') {
        const isOverdue = session.variables.cliente_vencido === 'true';
        const nextNode = this.resolveExistingMenuTarget(choice, isOverdue);
        if (!nextNode) {
          await this.runNode(ctx, session, flow, 'invalid_existing_option');
          return;
        }
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables: { ...session.variables, opcao_existente: choice },
          current_node: nextNode,
        });
        if (!updated) return;
        await this.runNode(ctx, updated, flow, nextNode);
        return;
      }

      if (node.variable === 'opcao_pos_cobranca') {
        const nextNode = node.options[choice];
        if (!nextNode) {
          await this.runNode(ctx, session, flow, node.invalidNode);
          return;
        }
        const variables = {
          ...session.variables,
          opcao_pos_cobranca: choice,
          // Nova verificação: limpa contrato para reexibir a lista se houver vários
          ...(nextNode === 'pos_check_payment' ? { pos_selected_loan_id: '' } : {}),
        };
        const updated = await updateAutomationSession(ctx.conversationId, {
          variables,
          current_node: nextNode,
        });
        if (!updated) return;
        if (nextNode === 'pos_check_payment') {
          await this.processPosPaymentCheck(ctx, updated, flow);
          return;
        }
        await this.runNode(ctx, updated, flow, nextNode);
        return;
      }

      const nextNode = node.options[choice];
      if (!nextNode) {
        await this.runNode(ctx, session, flow, node.invalidNode);
        return;
      }
      const variables = { ...session.variables, [node.variable]: choice };
      const updated = await updateAutomationSession(ctx.conversationId, {
        variables,
        current_node: nextNode,
      });
      if (!updated) return;
      await this.runNode(ctx, updated, flow, nextNode);
    }
  }

  private async runNode(
    ctx: InboundContext,
    session: AutomationSession,
    flow: AutomationFlow,
    nodeId: string
  ) {
    if (nodeId === 'pos_check_payment') {
      await this.processPosPaymentCheck(ctx, session, flow);
      return;
    }

    const node = flow.nodes[nodeId];
    if (!node) return;

    if (node.type === 'message') {
      await this.sendAutomationMessage(ctx, interpolate(node.text, session.variables));
      const nextId = node.next;
      const next = flow.nodes[nextId];
      if (next && (next.type === 'message' || next.type === 'handoff' || next.type === 'end')) {
        await this.runNode(ctx, session, flow, nextId);
        return;
      }
      // input / menu: fica aguardando a próxima mensagem do cliente
      await updateAutomationSession(ctx.conversationId, { current_node: nextId });
      return;
    }

    if (node.type === 'input' || node.type === 'menu') {
      await updateAutomationSession(ctx.conversationId, { current_node: nodeId });
      return;
    }

    if (node.type === 'handoff') {
      await this.sendAutomationMessage(ctx, interpolate(node.text, session.variables));
      if (session.variables.nome) {
        await applyConversationContactName(ctx.tenantId, ctx.conversationId, session.variables.nome);
      }
      await this.db.from('conversations').update({
        status: 'pending',
        assigned_to: null,
      }).eq('id', ctx.conversationId);
      await updateAutomationSession(ctx.conversationId, { status: 'handed_off', current_node: nodeId });
      await this.logExecution(session.automation_id, ctx, 'handoff');
      return;
    }

    if (node.type === 'end') {
      if (session.variables.nome) {
        await applyConversationContactName(ctx.tenantId, ctx.conversationId, session.variables.nome);
      }
      await updateAutomationSession(ctx.conversationId, { status: 'completed', current_node: nodeId });
      await this.logExecution(session.automation_id, ctx, 'completed');
    }
  }

  private async sendAutomationMessage(ctx: InboundContext, text: string) {
    const { data: conversation } = await this.db
      .from('conversations')
      .select(
        'remote_jid, contact_phone, instance_id, whatsapp_instances(instance_name, integration_type, admin_only, settings)'
      )
      .eq('id', ctx.conversationId)
      .single();

    if (!conversation) return;

    const instanceRow = (conversation.whatsapp_instances as {
      instance_name: string;
      integration_type?: string;
      admin_only?: boolean;
      settings?: Record<string, unknown>;
    } | {
      instance_name: string;
      integration_type?: string;
      admin_only?: boolean;
      settings?: Record<string, unknown>;
    }[] | null);

    const instance = Array.isArray(instanceRow) ? instanceRow[0] : instanceRow;
    if (!instance?.instance_name) return;

    await this.ensureCloudReady(ctx.tenantId, instance);

    const integrationType = getIntegrationType(instance);
    if (integrationType === 'datacrazy') {
      const { datacrazyWhatsappService } = await import('./datacrazy-whatsapp.service.js');
      await datacrazyWhatsappService.sendText({
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        instanceId: conversation.instance_id as string,
        remoteJid: conversation.remote_jid as string,
        content: text,
        userId: null,
      });
      return;
    }

    const number = normalizePhone(
      conversation.contact_phone || resolveSendRecipient(conversation.remote_jid as string)
    );
    const isCloud = integrationType === 'whatsapp-cloud';
    let result: { key?: { id?: string } };
    try {
      if (isCloud) {
        // Usa credenciais da conexão (Nexus 2.0 pode ter várias Cloud/Datacrazy)
        let metaCreds: { accessToken: string; phoneNumberId: string } | undefined;
        const settings = instance.settings || {};
        const settingsToken =
          typeof settings.meta_access_token === 'string' ? settings.meta_access_token : '';
        const settingsPhoneId =
          typeof settings.meta_phone_number_id === 'string' ? settings.meta_phone_number_id : '';
        if (settingsToken && settingsPhoneId) {
          metaCreds = { accessToken: settingsToken, phoneNumberId: settingsPhoneId };
        } else {
          const dcCreds = await resolveDatacrazyMetaCredentials({ settings });
          if (dcCreds?.accessToken && dcCreds.phoneNumberId) {
            metaCreds = {
              accessToken: dcCreds.accessToken,
              phoneNumberId: dcCreds.phoneNumberId,
            };
          }
        }
        const metaResult = await sendMetaTextMessage(number, text, metaCreds);
        result = { key: { id: metaResult.messageId } };
      } else {
        result = (await evolutionApi.sendText(
          instance.instance_name,
          number || resolveSendRecipient(conversation.remote_jid as string),
          text
        )) as {
          key?: { id?: string };
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (isMetaAuthError(msg)) throw new Error(metaAuthErrorMessage());
      throw err;
    }

    await this.db.from('messages').insert({
      tenant_id: ctx.tenantId,
      conversation_id: ctx.conversationId,
      instance_id: conversation.instance_id,
      external_id: result?.key?.id,
      direction: 'outbound',
      type: 'text',
      content: text,
      status: 'sent',
      metadata: { automation: true },
    });
  }

  private async logExecution(automationId: string, ctx: InboundContext, status: string) {
    await this.db.from('automation_logs').insert({
      automation_id: automationId,
      trigger_data: { conversation_id: ctx.conversationId, message: ctx.messageContent },
      status,
    });

    const { data: automation } = await this.db
      .from('automations')
      .select('execution_count')
      .eq('id', automationId)
      .single();

    await this.db
      .from('automations')
      .update({ execution_count: (automation?.execution_count || 0) + 1 })
      .eq('id', automationId);
  }

  private resolveFlowKind(
    triggerConfig: unknown,
    variables?: Record<string, string>
  ): string {
    if (variables?.flow_kind) return String(variables.flow_kind);
    if (isPosCobrancaAutomation(triggerConfig)) return 'pos_cobranca';
    if (isCreditApprovalAutomation(triggerConfig)) return 'credit_approval';
    if (isCreditRejectionAutomation(triggerConfig)) return 'credit_rejection';
    if (isWelcomePjAutomation(triggerConfig)) return 'welcome_pj';
    const cfg = (triggerConfig || {}) as { kind?: string; scope?: string };
    if (cfg.kind) return String(cfg.kind);
    if (cfg.scope === 'new_conversation') return 'welcome';
    return 'custom';
  }

  async getConversationFlowSession(tenantId: string, conversationId: string) {
    const session = await getAutomationSession(conversationId);
    if (!session || session.tenant_id !== tenantId) {
      return { session: null as null };
    }
    if (session.status === 'completed' || session.status === 'handed_off') {
      return { session: null as null };
    }

    const { data: automation } = await this.db
      .from('automations')
      .select('id, name, trigger_config')
      .eq('id', session.automation_id)
      .eq('tenant_id', tenantId)
      .maybeSingle();

    const kind = this.resolveFlowKind(automation?.trigger_config, session.variables);
    return {
      session: {
        automation_id: session.automation_id,
        automation_name: automation?.name || 'Fluxo',
        kind,
        status: session.status,
        current_node: session.current_node,
      },
    };
  }

  async pauseConversationFlow(tenantId: string, conversationId: string) {
    const session = await getAutomationSession(conversationId);
    if (!session || session.tenant_id !== tenantId) {
      throw new Error('Nenhum fluxo ativo nesta conversa');
    }
    if (session.status !== 'active') {
      throw new Error('Só é possível pausar um fluxo em andamento');
    }
    const updated = await updateAutomationSession(conversationId, { status: 'paused' });
    return this.getConversationFlowSession(tenantId, conversationId).then((r) => ({
      ...r,
      paused: true,
      current_node: updated?.current_node,
    }));
  }

  async resumeConversationFlow(tenantId: string, conversationId: string) {
    const session = await getAutomationSession(conversationId);
    if (!session || session.tenant_id !== tenantId) {
      throw new Error('Nenhum fluxo pausado nesta conversa');
    }
    if (session.status !== 'paused') {
      throw new Error('Só é possível retomar um fluxo pausado');
    }
    await updateAutomationSession(conversationId, { status: 'active' });
    return this.getConversationFlowSession(tenantId, conversationId);
  }

  async stopConversationFlow(tenantId: string, conversationId: string) {
    const session = await getAutomationSession(conversationId);
    if (!session || session.tenant_id !== tenantId) {
      throw new Error('Nenhum fluxo nesta conversa');
    }

    const phone =
      session.variables.contact_phone ||
      (await this.getConversationPhone(conversationId)) ||
      '';
    if (
      phone &&
      (session.variables.flow_kind === 'pos_cobranca' || session.variables.cobranca_enviada_em)
    ) {
      await clearPosCobrancaPhoneIndex(tenantId, phone);
    }

    await deleteAutomationSession(conversationId);
    return { stopped: true, conversation_id: conversationId };
  }

  /**
   * Inicia um fluxo interativo na conversa (substitui sessão anterior).
   * kinds: welcome | pos_cobranca | credit_approval | credit_rejection
   */
  async startConversationFlow(
    tenantId: string,
    conversationId: string,
    kind: string
  ) {
    const normalized = String(kind || '').trim().toLowerCase();
    switch (normalized) {
      case 'welcome':
      case 'boas_vindas':
        return this.triggerWelcomeForConversation(tenantId, conversationId);
      case 'credit_approval':
      case 'approval':
        return this.triggerCreditApprovalForConversation(tenantId, conversationId);
      case 'credit_rejection':
      case 'rejection':
        return this.triggerCreditRejectionForConversation(tenantId, conversationId);
      case 'pos_cobranca':
      case 'pos-cobranca': {
        const { data: conversation } = await this.db
          .from('conversations')
          .select('id, contact_name, contact_phone, remote_jid, client_id, is_group, clients(cpf)')
          .eq('id', conversationId)
          .eq('tenant_id', tenantId)
          .single();
        if (!conversation) throw new Error('Conversa não encontrada');
        if (conversation.is_group) throw new Error('Comando não disponível em grupos');

        const phone = normalizePhone(
          conversation.contact_phone || conversation.remote_jid || ''
        );
        if (!phone || phone.length < 10) {
          throw new Error('Conversa sem telefone válido para iniciar pós-cobrança');
        }

        const clientRow = conversation.clients as { cpf?: string | null } | null;
        await this.startPosCobrancaSession({
          tenantId,
          conversationId,
          phone,
          clientName: conversation.contact_name || 'Cliente',
          clientCpf: clientRow?.cpf || null,
        });

        const info = await this.getConversationFlowSession(tenantId, conversationId);
        if (!info.session) {
          throw new Error(
            'Automação de pós-cobrança não encontrada ou inativa. Ative em Automações.'
          );
        }
        return {
          conversation_id: conversationId,
          automation_id: info.session.automation_id,
          automation_name: info.session.automation_name,
          kind: 'pos_cobranca',
          started_at_node: info.session.current_node,
        };
      }
      default:
        throw new Error(
          'Fluxo inválido. Use: welcome, pos_cobranca, credit_approval ou credit_rejection'
        );
    }
  }
}

export const automationExecutor = new AutomationExecutorService();
