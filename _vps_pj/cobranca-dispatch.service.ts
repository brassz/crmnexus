import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { cobrancaExportService } from '../../infrastructure/cobranca/cobranca-export.service.js';
import { evolutionApi } from '../../infrastructure/evolution/evolution-api.service.js';
import {
  formatCurrencyBr,
  normalizePhone as normalizeCobrancaPhone,
  LEMBRETENOVO24HRS_TEMPLATE_NAME,
  LEMBRETENOVO24HRS_TEMPLATE_LANGUAGE,
} from '../../infrastructure/cobranca/cobranca-messages.js';
import { formatDateBr, todayBrazil } from '../../infrastructure/cobranca/date-brazil.js';
import {
  listMessageTemplates,
  listMessageTemplatesForInstance,
  listMessageTemplatesWithCredentials,
  sendMetaTemplateMessage,
  type MetaTemplate,
} from '../../infrastructure/meta/meta-cloud.service.js';
import {
  COBRANCA_24H_KIND,
  COBRANCA_DELAY_BETWEEN_MS,
  type Cobranca24hTriggerConfig,
  isCobranca24hAutomation,
} from '../automations/nexus-cobranca.flow.js';
import type { CobrancaExportItem, CobrancaFetchFilter } from '../../shared/types/cobranca.types.js';
import { COBRANCA_COMPANY_DEFS } from '../../shared/constants/cobranca-companies.js';
import { getIntegrationType } from './whatsapp-access.service.js';
import { resolveDatacrazyMetaCredentials } from './datacrazy-meta-credentials.js';
import { automationExecutor } from './automation-executor.service.js';
import {
  DispatchProgressTracker,
  type DispatchQueueItem,
} from './dispatch-progress.tracker.js';

interface CobrancaTemplateInfo {
  name: string;
  language: string;
  headerCount: number;
  bodyCount: number;
  header?: string;
  body?: string;
  footer?: string;
}

/** Substitui os placeholders {{...}} do texto pelos valores, na ordem. */
function fillTemplateText(text: string, values: string[]): string {
  let idx = 0;
  return text.replace(/\{\{[^{}]+\}\}/g, () => values[idx++] ?? '');
}

/** Reconstrói o texto completo do template (header + body + footer) já preenchido. */
function renderCobrancaTemplateText(
  template: CobrancaTemplateInfo,
  headerValues: string[],
  bodyValues: string[]
): string {
  const parts: string[] = [];
  if (template.header) parts.push(fillTemplateText(template.header, headerValues));
  if (template.body) parts.push(fillTemplateText(template.body, bodyValues));
  if (template.footer) parts.push(template.footer);
  return parts.join('\n\n').trim() || `[${template.name}]`;
}

function companyLabelFor(companyId: string): string {
  return COBRANCA_COMPANY_DEFS.find((c) => c.id === companyId)?.label || companyId;
}

function sanitizeTemplateParam(value: string | undefined | null, fallback = '-'): string {
  const trimmed = (value || '').trim();
  // Meta rejeita parâmetro vazio em template
  return trimmed || fallback;
}

/**
 * Variáveis do HEADER do template, na ordem:
 * {{1}} Nome do cliente
 */
function cobrancaHeaderValues(item: CobrancaExportItem): string[] {
  return [sanitizeTemplateParam(item.client_name, 'Cliente')];
}

/**
 * lembretecompleto24hrs / lembretecompleto24:
 * Novix é texto fixo no template. Body tem 5 vars (sem empresa / sem valor mínimo):
 * {{1}} Vencimento · {{2}} Valor total · {{3}} Aluguel · {{4}} PIX · {{5}} Titular
 */
function isLembreteCompletoTemplate(template: Pick<CobrancaTemplateInfo, 'name' | 'body' | 'bodyCount'>): boolean {
  if (/lembretecompleto/i.test(template.name || '')) return true;
  const body = template.body || '';
  if (template.bodyCount === 5 && /chave\s*pix/i.test(body) && /titular/i.test(body)) {
    return true;
  }
  return false;
}

/**
 * Variáveis do BODY do template, na ordem correta para o template selecionado.
 *
 * lembretenovo24hrs (6 vars):
 * {{1}} Empresa · {{2}} Vencimento · {{3}} Valor total quitação · {{4}} Aluguel · {{5}} PIX · {{6}} Titular
 *
 * lembretecompleto24hrs (5 vars — Novix fixo, sem empresa):
 * {{1}} Vencimento · {{2}} Valor total · {{3}} Aluguel · {{4}} PIX · {{5}} Titular
 */
function cobrancaBodyValues(
  item: CobrancaExportItem,
  companyLabel: string,
  template?: Pick<CobrancaTemplateInfo, 'name' | 'body' | 'bodyCount'>
): string[] {
  const capital = item.amounts?.capital ?? 0;
  const aluguel = item.amounts?.juros ?? 0;
  const quitacao = capital + aluguel;
  const due = sanitizeTemplateParam(formatDateBr(item.due_date), '-');
  const total = sanitizeTemplateParam(formatCurrencyBr(quitacao), 'R$ 0,00');
  const rent = sanitizeTemplateParam(formatCurrencyBr(aluguel), 'R$ 0,00');
  const pix = sanitizeTemplateParam(item.pix?.chave, '-');
  const holder = sanitizeTemplateParam(item.pix?.titular, '-');

  if (template && isLembreteCompletoTemplate(template)) {
    return [due, total, rent, pix, holder];
  }

  return [
    sanitizeTemplateParam(companyLabel, 'Empresa'),
    due,
    total,
    rent,
    pix,
    holder,
  ];
}

function buildCobrancaTemplateComponents(
  item: CobrancaExportItem,
  template: CobrancaTemplateInfo,
  companyLabel: string
): Record<string, unknown>[] | undefined {
  const components: Record<string, unknown>[] = [];

  if (template.headerCount > 0) {
    const headerValues = cobrancaHeaderValues(item);
    const parameters = Array.from({ length: template.headerCount }, (_, i) => ({
      type: 'text',
      text: sanitizeTemplateParam(headerValues[i], '-'),
    }));
    components.push({ type: 'header', parameters });
  }

  if (template.bodyCount > 0) {
    const bodyValues = cobrancaBodyValues(item, companyLabel, template);
    const parameters = Array.from({ length: template.bodyCount }, (_, i) => ({
      type: 'text',
      text: sanitizeTemplateParam(bodyValues[i], '-'),
    }));
    components.push({ type: 'body', parameters });
  }

  return components.length ? components : undefined;
}

export interface CobrancaDispatchResult {
  sent: number;
  skipped: number;
  failed: number;
  total: number;
  errors: string[];
  run_date: string;
  cancelled?: boolean;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sleepInterruptible(ms: number, shouldStop: () => boolean) {
  const step = 500;
  let remaining = ms;
  while (remaining > 0) {
    if (shouldStop()) return true;
    const chunk = Math.min(step, remaining);
    await sleep(chunk);
    remaining -= chunk;
  }
  return shouldStop();
}

function toQueueItem(item: CobrancaExportItem, company: string): DispatchQueueItem {
  return {
    name: item.client_name || 'Cliente',
    phone: normalizeCobrancaPhone(item.client_phone) || item.client_phone || '',
    company,
  };
}

function toWhatsAppJid(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return `${digits}@s.whatsapp.net`;
}

export class CobrancaDispatchService {
  private db = getSupabaseAdmin();
  private running = new Set<string>();
  private stopRequested = new Set<string>();
  private progress = new DispatchProgressTracker();

  isRunning(automationId: string) {
    return this.running.has(automationId);
  }

  getProgress(automationId: string) {
    return this.progress.get(automationId);
  }

  listProgress() {
    return this.progress.listAll();
  }

  stopAutomation(automationId: string) {
    if (!this.running.has(automationId)) {
      return { stopped: false, running: false as const };
    }
    this.stopRequested.add(automationId);
    return { stopped: true, running: true as const };
  }

  private shouldStop(automationId: string) {
    return this.stopRequested.has(automationId);
  }

  async startAutomation(
    tenantId: string,
    automationId: string,
    options?: {
      skipDuplicates?: boolean;
      templateName?: string;
      templateLanguage?: string;
      companyIds?: string[];
      instanceId?: string;
      filter?: CobrancaFetchFilter;
      unpaidTodayOnly?: boolean;
    }
  ) {
    if (this.running.has(automationId)) {
      throw new Error('Cobranças já em andamento. Use Parar para interromper o disparo atual.');
    }

    this.stopRequested.delete(automationId);

    const { data: automation, error: automationError } = await this.db
      .from('automations')
      .select('id, tenant_id, trigger_config, is_active')
      .eq('id', automationId)
      .eq('tenant_id', tenantId)
      .single();

    if (automationError || !automation) throw new Error('Automação não encontrada');
    if (!isCobranca24hAutomation(automation.trigger_config)) {
      throw new Error('Automação inválida para cobrança 24h');
    }

    const instance = options?.instanceId
      ? await this.getInstanceById(tenantId, options.instanceId)
      : await this.getConnectedInstance(tenantId);
    if (!instance) {
      throw new Error('Nenhuma instância WhatsApp conectada no Nexus 2.0');
    }

    const config = automation.trigger_config as Cobranca24hTriggerConfig;
    const delayMs = config.delay_between_ms ?? COBRANCA_DELAY_BETWEEN_MS;
    const runDate = todayBrazil();
    const templateName = options?.templateName || LEMBRETENOVO24HRS_TEMPLATE_NAME;

    // Responde imediato: fila/progresso abrem no painel enquanto a lista é montada
    this.running.add(automationId);
    this.progress.start({
      automationId,
      kind: COBRANCA_24H_KIND,
      title: 'Empréstimos',
      total: 0,
      delayMs,
      queue: [],
      preparing: true,
      message: 'Preparando fila de cobranças…',
    });

    void this.db.from('automation_logs').insert({
      automation_id: automationId,
      trigger_data: {
        kind: COBRANCA_24H_KIND,
        run_date: runDate,
        status: 'started',
        preparing: true,
        delay_between_ms: delayMs,
        filter: options?.filter || null,
        template_name: templateName,
        instance_id: instance.id,
      },
      status: 'running',
    });

    void this.runAutomation(tenantId, automationId, {
      skipDuplicates: options?.skipDuplicates ?? false,
      requireActive: false,
      templateName,
      templateLanguage:
        options?.templateLanguage || LEMBRETENOVO24HRS_TEMPLATE_LANGUAGE,
      companyIds: options?.companyIds,
      instanceId: instance.id,
      filter: options?.filter,
      delayMs,
      unpaidTodayOnly: options?.unpaidTodayOnly,
    })
      .then((result) => {
        // finish() já é chamado dentro de runAutomation
        console.log(
          `[CobrancaDispatch] automation=${automationId} done sent=${result.sent} skipped=${result.skipped} failed=${result.failed}`
        );
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Falha no disparo';
        this.progress.finish(automationId, true, msg);
        console.error(`[CobrancaDispatch] automation=${automationId} failed:`, err);
        void this.db.from('automation_logs').insert({
          automation_id: automationId,
          trigger_data: {
            kind: COBRANCA_24H_KIND,
            run_date: runDate,
            error: msg,
          },
          status: 'failed',
        });
      })
      .finally(() => {
        this.running.delete(automationId);
        this.stopRequested.delete(automationId);
      });

    return {
      status: 'started' as const,
      preparing: true,
      run_date: runDate,
      total_pending: 0,
      delay_between_ms: delayMs,
      delay_between_minutes: delayMs / 60_000,
    };
  }

  async findActiveCobrancaAutomations() {
    const { data, error } = await this.db
      .from('automations')
      .select('id, tenant_id, trigger_config, is_active')
      .eq('is_active', true)
      .eq('trigger_type', 'payment_received');

    if (error) throw new Error(error.message);

    return (data || []).filter((row) => isCobranca24hAutomation(row.trigger_config));
  }

  private async wasSentToday(automationId: string, phone: string, company: string, runDate: string) {
    const { data } = await this.db
      .from('automation_logs')
      .select('id')
      .eq('automation_id', automationId)
      .eq('status', 'sent')
      .contains('trigger_data', { phone, company, run_date: runDate })
      .limit(1);

    return (data?.length || 0) > 0;
  }

  private async getConnectedInstance(tenantId: string) {
    const { data } = await this.db
      .from('whatsapp_instances')
      .select('id, instance_name, status, integration_type, settings')
      .eq('tenant_id', tenantId)
      .eq('status', 'connected')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    return data;
  }

  private async getInstanceById(tenantId: string, instanceId: string) {
    const { data } = await this.db
      .from('whatsapp_instances')
      .select('id, instance_name, status, integration_type, settings')
      .eq('tenant_id', tenantId)
      .eq('id', instanceId)
      .maybeSingle();

    if (!data) throw new Error('Instância WhatsApp não encontrada');
    if (data.status !== 'connected') {
      throw new Error('A instância selecionada não está conectada');
    }
    return data;
  }

  private isCloudInstance(instance: {
    integration_type?: string | null;
    settings?: unknown;
  }) {
    return (
      getIntegrationType({
        integration_type: instance.integration_type,
        settings: (instance.settings as Record<string, unknown> | null) ?? null,
      }) === 'whatsapp-cloud'
    );
  }

  private isDatacrazyInstance(instance: {
    integration_type?: string | null;
    settings?: unknown;
  }) {
    return (
      getIntegrationType({
        integration_type: instance.integration_type,
        settings: (instance.settings as Record<string, unknown> | null) ?? null,
      }) === 'datacrazy'
    );
  }

  private matchTemplate(
    templates: MetaTemplate[],
    name: string,
    language?: string
  ): MetaTemplate | undefined {
    return (
      templates.find((t) => t.name === name && (!language || t.language === language)) ||
      templates.find((t) => t.name === name)
    );
  }

  private async resolveTemplate(
    name: string,
    language?: string,
    instance?: {
      instance_name: string;
      integration_type?: string | null;
      settings?: unknown;
    } | null
  ): Promise<CobrancaTemplateInfo> {
    const sourcesTried: string[] = [];
    let matched: MetaTemplate | undefined;

    // 1) Instância selecionada (Cloud ou Datacrazy)
    if (instance && this.isDatacrazyInstance(instance)) {
      sourcesTried.push('Datacrazy');
      const creds = await resolveDatacrazyMetaCredentials({
        settings: (instance.settings as Record<string, unknown> | null) ?? null,
      });
      if (creds) {
        const templates = await listMessageTemplatesWithCredentials({
          accessToken: creds.accessToken,
          wabaId: creds.wabaId,
        });
        matched = this.matchTemplate(templates, name, language);
      }
    } else if (instance && this.isCloudInstance(instance)) {
      sourcesTried.push(`Cloud (${instance.instance_name})`);
      const templates = await listMessageTemplatesForInstance(instance.instance_name);
      matched = this.matchTemplate(templates, name, language);
    }

    // 2) Fallback Datacrazy (.env / conexão padrão) — templates aprovados no WABA do atendimento
    if (!matched) {
      sourcesTried.push('Datacrazy (fallback)');
      try {
        const creds = await resolveDatacrazyMetaCredentials(
          instance
            ? { settings: (instance.settings as Record<string, unknown> | null) ?? null }
            : null
        );
        if (creds) {
          const templates = await listMessageTemplatesWithCredentials({
            accessToken: creds.accessToken,
            wabaId: creds.wabaId,
          });
          matched = this.matchTemplate(templates, name, language);
        }
      } catch (err) {
        console.warn(
          '[Cobrança] fallback Datacrazy templates:',
          err instanceof Error ? err.message : err
        );
      }
    }

    // 3) Fallback Meta Cloud global (.env)
    if (!matched) {
      sourcesTried.push('Meta Cloud (.env)');
      const templates = await listMessageTemplates();
      matched = this.matchTemplate(templates, name, language);
    }

    if (!matched) {
      throw new Error(
        `Template "${name}" não encontrado ou não aprovado (buscou em: ${sourcesTried.join(', ')})`
      );
    }

    return {
      name: matched.name,
      language: matched.language,
      headerCount: matched.header_variable_count || 0,
      bodyCount: matched.body_variable_count || 0,
      header: matched.header,
      body: matched.body,
      footer: matched.footer,
    };
  }

  private async ensureConversation(
    tenantId: string,
    instanceId: string,
    phone: string,
    clientName: string
  ) {
    const jid = toWhatsAppJid(phone);
    const phoneDigits = phone.replace(/\D/g, '');
    const variants = Array.from(
      new Set([
        phoneDigits,
        phoneDigits.startsWith('55') ? phoneDigits.slice(2) : `55${phoneDigits}`,
      ].filter((v) => v.length >= 10))
    );

    // Preferir conversa já existente na mesma conexão (Datacrazy usa remote_jid datacrazy:…)
    if (variants.length) {
      const { data: byPhone } = await this.db
        .from('conversations')
        .select('id, remote_jid, contact_phone')
        .eq('tenant_id', tenantId)
        .eq('instance_id', instanceId)
        .in('contact_phone', variants)
        .order('last_message_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (byPhone?.id) {
        await this.db
          .from('conversations')
          .update({
            contact_name: clientName,
            contact_phone: phoneDigits,
            status: 'open',
            updated_at: new Date().toISOString(),
          })
          .eq('id', byPhone.id);
        return byPhone.id as string;
      }
    }

    const { data: existing } = await this.db
      .from('conversations')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('instance_id', instanceId)
      .eq('remote_jid', jid)
      .maybeSingle();

    if (existing) {
      await this.db
        .from('conversations')
        .update({
          contact_name: clientName,
          contact_phone: phoneDigits,
          status: 'open',
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id);
      return existing.id;
    }

    const { data: created, error } = await this.db
      .from('conversations')
      .insert({
        tenant_id: tenantId,
        instance_id: instanceId,
        remote_jid: jid,
        contact_name: clientName,
        contact_phone: phoneDigits,
        status: 'open',
        is_group: false,
      })
      .select('id')
      .single();

    if (error || !created) throw new Error(error?.message || 'Erro ao criar conversa');
    return created.id;
  }

  private async sendItem(
    tenantId: string,
    automationId: string,
    instance: {
      id: string;
      instance_name: string;
      integration_type?: string | null;
      settings?: unknown;
    },
    company: string,
    item: CobrancaExportItem,
    runDate: string,
    skipDuplicates: boolean,
    template?: CobrancaTemplateInfo,
    options?: { skipAutomationLog?: boolean }
  ): Promise<'sent' | 'skipped' | 'failed'> {
    const phone = normalizeCobrancaPhone(item.client_phone);
    if (!phone || phone.length < 10) {
      return 'skipped';
    }

    if (skipDuplicates && (await this.wasSentToday(automationId, phone, company, runDate))) {
      return 'skipped';
    }

    const skipLog = Boolean(options?.skipAutomationLog);

    try {
      const conversationId = await this.ensureConversation(
        tenantId,
        instance.id,
        phone,
        item.client_name || 'Cliente'
      );

      let externalId: string | undefined;
      let storedContent = item.message_text;
      const isCloud = this.isCloudInstance(instance);
      const isDatacrazy = this.isDatacrazyInstance(instance);
      const companyLabel = companyLabelFor(company);

      if (template) {
        storedContent = renderCobrancaTemplateText(
          template,
          cobrancaHeaderValues(item),
          cobrancaBodyValues(item, companyLabel, template)
        );

        if (isCloud || isDatacrazy) {
          const components = buildCobrancaTemplateComponents(item, template, companyLabel);
          let metaCreds: { accessToken: string; phoneNumberId: string } | undefined;
          if (isDatacrazy) {
            const creds = await resolveDatacrazyMetaCredentials({
              settings: (instance.settings as Record<string, unknown> | null) ?? null,
            });
            if (!creds?.phoneNumberId) {
              throw new Error(
                'Credenciais Meta da conexão Datacrazy incompletas para enviar template'
              );
            }
            metaCreds = {
              accessToken: creds.accessToken,
              phoneNumberId: creds.phoneNumberId,
            };
          }
          const sendResult = await sendMetaTemplateMessage(
            phone,
            { name: template.name, language: template.language },
            components,
            metaCreds
          );
          externalId = sendResult.messageId;
        } else {
          const result = (await evolutionApi.sendText(
            instance.instance_name,
            phone,
            storedContent
          )) as { key?: { id?: string } };
          externalId = result?.key?.id;
        }
      } else {
        const result = (await evolutionApi.sendText(
          instance.instance_name,
          phone,
          item.message_text
        )) as { key?: { id?: string } };
        externalId = result?.key?.id;
      }

      await this.db.from('messages').insert({
        tenant_id: tenantId,
        conversation_id: conversationId,
        instance_id: instance.id,
        external_id: externalId,
        direction: 'outbound',
        type: 'text',
        content: storedContent,
        status: 'sent',
        metadata: {
          automation: !skipLog,
          cobranca_24h: true,
          setor_cobranca: skipLog,
          company,
          ...(template
            ? {
                template_name: template.name,
                channel: isDatacrazy
                  ? 'datacrazy'
                  : isCloud
                    ? 'whatsapp-cloud'
                    : 'evolution',
              }
            : {}),
        },
      });

      await this.db
        .from('conversations')
        .update({
          last_message_at: new Date().toISOString(),
          last_message_preview: storedContent.slice(0, 100),
        })
        .eq('id', conversationId);

      if (!skipLog) {
        await this.db.from('automation_logs').insert({
          automation_id: automationId,
          trigger_data: {
            phone,
            company,
            client_name: item.client_name,
            run_date: runDate,
            due_date: item.due_date,
            amount: item.amounts?.total,
            ...(template ? { template_name: template.name } : {}),
          },
          status: 'sent',
        });
      }

      // Inicia fluxo pós-cobrança: ao responder, recebe o menu
      try {
        await automationExecutor.startPosCobrancaSession({
          tenantId,
          conversationId,
          phone,
          clientName: item.client_name || 'Cliente',
          company: companyLabelFor(company),
          companyId: company,
          loanId: item.loan_id || (item.installment?.loan_id as string | undefined),
          clientCpf: item.client_cpf,
          dueDate: item.due_date,
          capital: item.amounts?.capital,
          interest: item.amounts?.juros,
          pixKey: item.pix?.chave,
          pixHolder: item.pix?.titular,
          pixBank: item.pix?.banco,
        });
      } catch (err) {
        console.warn(
          '[Cobrança] falha ao iniciar fluxo pós-cobrança:',
          err instanceof Error ? err.message : err
        );
      }

      return 'sent';
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao enviar';
      if (!skipLog) {
        await this.db.from('automation_logs').insert({
          automation_id: automationId,
          trigger_data: {
            phone,
            company,
            client_name: item.client_name,
            run_date: runDate,
            error: message,
          },
          status: 'failed',
        });
      }
      return 'failed';
    }
  }

  async runAutomation(
    tenantId: string,
    automationId: string,
    options?: {
      skipDuplicates?: boolean;
      delayMs?: number;
      requireActive?: boolean;
      templateName?: string;
      templateLanguage?: string;
      companyIds?: string[];
      instanceId?: string;
      filter?: CobrancaFetchFilter;
      unpaidTodayOnly?: boolean;
    }
  ): Promise<CobrancaDispatchResult> {
    const { data: automation, error: automationError } = await this.db
      .from('automations')
      .select('id, tenant_id, trigger_config, is_active, execution_count')
      .eq('id', automationId)
      .eq('tenant_id', tenantId)
      .single();

    if (automationError || !automation) throw new Error('Automação não encontrada');
    if (options?.requireActive !== false && !automation.is_active) {
      throw new Error('Automação está desativada');
    }
    if (!isCobranca24hAutomation(automation.trigger_config)) {
      throw new Error('Automação inválida para cobrança 24h');
    }

    const config = automation.trigger_config as Cobranca24hTriggerConfig;
    const delayMs = options?.delayMs ?? config.delay_between_ms ?? COBRANCA_DELAY_BETWEEN_MS;
    const skipDuplicates = options?.skipDuplicates ?? false;
    const runDate = todayBrazil();

    const instance = options?.instanceId
      ? await this.getInstanceById(tenantId, options.instanceId)
      : await this.getConnectedInstance(tenantId);
    if (!instance) {
      throw new Error('Nenhuma instância WhatsApp conectada no Nexus 2.0');
    }

    const result: CobrancaDispatchResult = {
      sent: 0,
      skipped: 0,
      failed: 0,
      total: 0,
      errors: [],
      run_date: runDate,
    };

    this.progress.setMessage(automationId, 'Validando template…');
    if (this.shouldStop(automationId)) {
      result.cancelled = true;
      this.progress.finish(automationId, true, 'Interrompido pelo usuário');
      return result;
    }
    const template = await this.resolveTemplate(
      options?.templateName || LEMBRETENOVO24HRS_TEMPLATE_NAME,
      options?.templateLanguage || LEMBRETENOVO24HRS_TEMPLATE_LANGUAGE,
      instance
    );

    if (this.shouldStop(automationId)) {
      result.cancelled = true;
      this.progress.finish(automationId, true, 'Interrompido pelo usuário');
      return result;
    }
    this.progress.setMessage(automationId, 'Buscando clientes…');
    const exportData = await cobrancaExportService.fetchAll(options?.filter);

    const companyFilter =
      options?.companyIds && options.companyIds.length
        ? new Set(options.companyIds)
        : null;

    const queue: Array<{ company: string; item: CobrancaExportItem }> = [];
    for (const companyExport of exportData.companies) {
      if (companyFilter && !companyFilter.has(companyExport.company)) continue;
      if (companyExport.error) {
        result.errors.push(`${companyExport.company_label}: ${companyExport.error}`);
        continue;
      }
      for (const item of companyExport.items) {
        if (options?.unpaidTodayOnly) {
          const last = item.last_payment_at;
          if (last) {
            const paidDay = new Date(last).toLocaleDateString('en-CA', {
              timeZone: 'America/Sao_Paulo',
            });
            if (paidDay === runDate) continue;
          }
          if ((item.amounts?.total || 0) <= 0) continue;
        }
        queue.push({ company: companyExport.company, item });
      }
    }
    result.total = queue.length;
    const queueItems = queue.map(({ company, item }) => toQueueItem(item, company));

    if (this.shouldStop(automationId)) {
      result.cancelled = true;
      this.progress.finish(automationId, true, 'Interrompido pelo usuário');
      return result;
    }

    if (!this.progress.get(automationId)?.running) {
      this.progress.start({
        automationId,
        kind: COBRANCA_24H_KIND,
        title: 'Empréstimos',
        total: queue.length,
        delayMs,
        queue: queueItems,
      });
    } else {
      this.progress.setMessage(automationId, 'Montando fila…');
      this.progress.setQueue(automationId, queueItems, delayMs);
    }

    if (queue.length === 0) {
      return result;
    }

    this.progress.setMessage(automationId, 'Enviando…');

    for (let i = 0; i < queue.length; i++) {
      if (this.shouldStop(automationId)) {
        result.cancelled = true;
        break;
      }

      const { company, item } = queue[i];
      const status = await this.sendItem(
        tenantId,
        automationId,
        instance,
        company,
        item,
        runDate,
        skipDuplicates,
        template
      );

      if (status === 'sent') result.sent += 1;
      else if (status === 'skipped') result.skipped += 1;
      else result.failed += 1;

      this.progress.markItem(automationId, status, queueItems, i + 1);

      if (delayMs > 0 && i < queue.length - 1) {
        const stopped = await sleepInterruptible(delayMs, () => this.shouldStop(automationId));
        if (stopped) {
          result.cancelled = true;
          break;
        }
      }
    }

    this.progress.finish(
      automationId,
      Boolean(result.cancelled),
      result.cancelled
        ? 'Interrompido pelo usuário'
        : queue.length === 0
          ? 'Nenhum cliente encontrado para o filtro'
          : `Concluído — ${result.sent} enviado(s), ${result.skipped} pulado(s), ${result.failed} falha(s)`
    );

    await this.db
      .from('automations')
      .update({ execution_count: (automation.execution_count || 0) + 1 })
      .eq('id', automationId);

    await this.db.from('automation_logs').insert({
      automation_id: automationId,
      trigger_data: {
        kind: COBRANCA_24H_KIND,
        run_date: runDate,
        summary: result,
        cancelled: Boolean(result.cancelled),
      },
      status: result.cancelled ? 'cancelled' : 'completed',
    });

    return result;
  }

  async runAllScheduled(hourBrazil: number) {
    const automations = await this.findActiveCobrancaAutomations();
    const results: Array<{ automationId: string; tenantId: string; result?: CobrancaDispatchResult; error?: string }> = [];

    for (const automation of automations) {
      const config = automation.trigger_config as Cobranca24hTriggerConfig;
      const scheduleHour = config.schedule_hour ?? 8;
      if (scheduleHour !== hourBrazil) continue;

      try {
        const result = await this.runAutomation(automation.tenant_id, automation.id, {
          requireActive: true,
        });
        results.push({ automationId: automation.id, tenantId: automation.tenant_id, result });
      } catch (err) {
        results.push({
          automationId: automation.id,
          tenantId: automation.tenant_id,
          error: err instanceof Error ? err.message : 'Erro',
        });
      }
    }

    return results;
  }

  /**
   * Envio avulso (Setor Cobrança) — sem automação agendada.
   */
  async sendManualItem(
    tenantId: string,
    options: {
      instanceId: string;
      company: string;
      item: CobrancaExportItem;
      templateName?: string;
      templateLanguage?: string;
    }
  ): Promise<{ status: 'sent' | 'skipped' | 'failed'; error?: string }> {
    const instance = await this.getInstanceById(tenantId, options.instanceId);
    const runDate = todayBrazil();
    let template: CobrancaTemplateInfo | undefined;
    try {
      template = await this.resolveTemplate(
        options.templateName || LEMBRETENOVO24HRS_TEMPLATE_NAME,
        options.templateLanguage || LEMBRETENOVO24HRS_TEMPLATE_LANGUAGE,
        instance
      );
    } catch {
      template = undefined;
    }

    // automationId sintético só para logs/dedupe do dia (não precisa existir na tabela)
    const syntheticAutomationId = `setor-manual:${tenantId}`;
    const status = await this.sendItem(
      tenantId,
      syntheticAutomationId,
      instance,
      options.company,
      options.item,
      runDate,
      false,
      template,
      { skipAutomationLog: true }
    );

    if (status === 'failed') {
      return { status, error: 'Falha ao enviar cobrança' };
    }
    return { status };
  }
}

export const cobrancaDispatchService = new CobrancaDispatchService();
