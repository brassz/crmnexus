import OpenAI from 'openai';
import { config } from '../../config/index.js';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { getCobrancaSupabaseService } from '../../infrastructure/cobranca/cobranca-supabase.service.js';
import { formatCurrencyBr } from '../../infrastructure/cobranca/cobranca-messages.js';
import { evolutionApi } from '../../infrastructure/evolution/evolution-api.service.js';
import { sendMetaTextMessage, isMetaAuthError, metaAuthErrorMessage } from '../../infrastructure/meta/meta-cloud.service.js';
import { getIntegrationType } from './whatsapp-access.service.js';
import { resolveDatacrazyMetaCredentials } from './datacrazy-meta-credentials.js';
import {
  normalizePhone,
  resolveSendRecipient,
  buildPersonalRemoteJid,
} from './whatsapp.service.js';
import {
  getInfoAssistantEnvConfig,
  parseTenantInfoAssistantSettings,
  phonesMatchLoose,
  normalizeAllowedPhones,
  type TenantInfoAssistantSettings,
} from '../../shared/constants/info-assistant.js';
import type {
  InfoAssistantIntent,
  InfoAssistantQuery,
  InfoClientMatch,
} from '../../shared/types/info-assistant.types.js';
import { isValidCpfDigits, normalizeCpf } from '../../infrastructure/cobranca/cobranca-client-lookup.js';
import { ollamaService } from '../../infrastructure/ollama/ollama.service.js';
import {
  clearPendingAction,
  getPendingAction,
  setPendingAction,
  type AssistantPendingAction,
  type PendingAssignPayload,
  type PendingCobrancaPayload,
  type PendingCreateUserPayload,
} from '../../infrastructure/cache/info-assistant-actions.store.js';
import {
  companyLabelsFor,
  infoAssistantActionsService,
  matchCobrancaCompanies,
  parseAssistantRole,
  parseBrazilDate,
  parseCompanyMenuChoices,
  parseMenuChoice,
  parseStartDecision,
} from './info-assistant-actions.service.js';
import { COBRANCA_COMPANY_DEFS } from '../../shared/constants/cobranca-companies.js';

export interface InfoAssistantInbound {
  tenantId: string;
  instanceId: string;
  instanceName: string;
  conversationId: string;
  messageContent: string;
  instancePhone?: string | null;
}

function formatDateBr(iso: string): string {
  const d = iso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return iso;
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
}

function formatDateTimeBr(iso: string): string {
  try {
    return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  } catch {
    return iso;
  }
}

function maskCpf(cpf: string | null): string {
  const d = normalizeCpf(cpf || '');
  if (d.length !== 11) return cpf || '—';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

const PAYMENT_TYPE_LABELS: Record<string, string> = {
  interest_renewal: 'PAGO JUROS (RENOVADO)',
  capital_interest_renewal: 'CAPITAL + JUROS PAGO (RENOVAÇÃO)',
  renewal: 'PAGO JUROS (RENOVADO)',
  early_payment_interest_renewal: 'PAGO JUROS ANTECIPADO (RENOVADO)',
  early_payment_partial_interest: 'PAGO PARCIAL DE JUROS (ANTECIPADO)',
  partial_interest: 'PAGO PARCIAL DE JUROS',
  capital: 'PAGO CAPITAL',
  interest: 'PAGO JUROS',
  full_payment: 'QUITAÇÃO',
  settlement: 'QUITAÇÃO',
};

function formatPaymentTypeLabel(type?: string | null): string {
  if (!type?.trim()) return '';
  const key = type.trim().toLowerCase();
  return PAYMENT_TYPE_LABELS[key] || type.replace(/_/g, ' ').toUpperCase();
}

const STOP_WORDS = new Set([
  'preciso',
  'quero',
  'me',
  'passa',
  'passar',
  'envie',
  'enviar',
  'manda',
  'mandar',
  'relatorio',
  'relatório',
  'completo',
  'ultimos',
  'últimos',
  'ultimo',
  'último',
  'emprestimos',
  'empréstimos',
  'emprestimo',
  'empréstimo',
  'pagamentos',
  'pagamento',
  'endereco',
  'endereço',
  'da',
  'do',
  'de',
  'dos',
  'das',
  'cliente',
  'clienta',
  'com',
  'cpf',
  'o',
  'a',
  'os',
  'as',
  'um',
  'uma',
  'por',
  'para',
  'favor',
  'sobre',
  'informacoes',
  'informações',
  'info',
  'dados',
  'boa',
  'bom',
  'tarde',
  'noite',
  'dia',
]);

export class InfoAssistantService {
  private db = getSupabaseAdmin();

  async getTenantSettings(tenantId: string): Promise<TenantInfoAssistantSettings> {
    const { data } = await this.db
      .from('tenants')
      .select('settings')
      .eq('id', tenantId)
      .maybeSingle();

    const settings = (data?.settings || {}) as Record<string, unknown>;
    return parseTenantInfoAssistantSettings(settings.info_assistant, true);
  }

  async updateTenantSettings(
    tenantId: string,
    input: {
      enabled?: boolean;
      instance_id?: string | null;
      allowed_phones?: string[];
      digest_hour?: number;
    }
  ): Promise<TenantInfoAssistantSettings> {
    const { data: current, error: readError } = await this.db
      .from('tenants')
      .select('settings')
      .eq('id', tenantId)
      .single();

    if (readError || !current) throw new Error('Empresa não encontrada');

    const prevSettings = (current.settings || {}) as Record<string, unknown>;
    const prev = parseTenantInfoAssistantSettings(prevSettings.info_assistant, true);

    let instanceId =
      input.instance_id !== undefined ? input.instance_id : prev.instance_id;
    if (instanceId) {
      const { data: inst } = await this.db
        .from('whatsapp_instances')
        .select('id')
        .eq('id', instanceId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!inst) throw new Error('Conexão WhatsApp inválida para este workspace');
    } else {
      instanceId = null;
    }

    let digestHour = prev.digest_hour;
    if (input.digest_hour !== undefined) {
      const h = Number(input.digest_hour);
      if (!Number.isFinite(h) || h < 0 || h > 23) {
        throw new Error('Horário do aviso diário inválido (use 0 a 23)');
      }
      digestHour = h;
    }

    const next: TenantInfoAssistantSettings = {
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : prev.enabled,
      instance_id: instanceId,
      allowed_phones:
        input.allowed_phones !== undefined
          ? normalizeAllowedPhones(input.allowed_phones)
          : prev.allowed_phones,
      digest_hour: digestHour,
    };

    const { error } = await this.db
      .from('tenants')
      .update({
        settings: {
          ...prevSettings,
          info_assistant: next,
        },
      })
      .eq('id', tenantId);

    if (error) throw new Error(error.message);
    return next;
  }

  private matchesEnvBotInstance(instance: {
    phone_number?: string | null;
    instance_name?: string | null;
  }): boolean {
    const cfg = getInfoAssistantEnvConfig();
    if (!cfg.enabled) return false;
    if (cfg.instanceName && instance.instance_name?.toLowerCase() === cfg.instanceName) {
      return true;
    }
    return phonesMatchLoose(instance.phone_number, cfg.botPhone);
  }

  private isAuthorizedWithSettings(
    phone: string | null | undefined,
    settings: TenantInfoAssistantSettings
  ): boolean {
    if (!settings.allowed_phones.length) return false;
    return settings.allowed_phones.some((allowed) => phonesMatchLoose(phone, allowed));
  }

  private isBotLine(
    instance: {
      id?: string;
      phone_number?: string | null;
      instance_name?: string | null;
    },
    settings: TenantInfoAssistantSettings
  ): boolean {
    if (!settings.enabled) return false;
    if (settings.instance_id) {
      return Boolean(instance.id && instance.id === settings.instance_id);
    }
    // Sem conexão salva: fallback env (compatibilidade)
    return this.matchesEnvBotInstance(instance);
  }

  /** Linha do bot configurada (ou fallback env). */
  async shouldHandle(
    instance: {
      id?: string;
      tenant_id?: string;
      phone_number?: string | null;
      instance_name?: string | null;
    },
    _conversationId: string
  ): Promise<boolean> {
    if (!instance.tenant_id) return false;
    const settings = await this.getTenantSettings(instance.tenant_id);
    if (!settings.enabled) return false;
    return this.isBotLine(instance, settings);
  }

  /**
   * Processa mensagem do assistente. Retorna true se tratou (não rodar automação).
   */
  async handleInbound(ctx: InfoAssistantInbound): Promise<boolean> {
    const settings = await this.getTenantSettings(ctx.tenantId);
    if (!settings.enabled) return false;

    const { data: conversation } = await this.db
      .from('conversations')
      .select('id, contact_phone, remote_jid, instance_id')
      .eq('id', ctx.conversationId)
      .single();

    if (!conversation) return false;

    const onBotLine = this.isBotLine(
      {
        id: ctx.instanceId,
        phone_number: ctx.instancePhone,
        instance_name: ctx.instanceName,
      },
      settings
    );
    if (!onBotLine) return false;

    const senderPhone = normalizePhone(
      conversation.contact_phone || resolveSendRecipient(conversation.remote_jid as string)
    );

    if (!this.isAuthorizedWithSettings(senderPhone, settings)) {
      console.warn('[InfoAssistant] remetente não autorizado:', senderPhone);
      await this.reply(
        ctx,
        '⛔ Este número não está autorizado a consultar o assistente Nexus.\nPeça ao administrador para liberar seu número em Configurações.'
      );
      return true;
    }

    console.info('[InfoAssistant] consulta de', senderPhone, '→', (ctx.messageContent || '').slice(0, 80));

    const text = (ctx.messageContent || '').trim();
    if (!text || text === '[mídia]') {
      await this.reply(ctx, this.helpText());
      return true;
    }

    const pendingHandled = await this.handlePendingAction(ctx, senderPhone, text);
    if (pendingHandled) return true;

    // Confirmação do digest diário (1 = iniciar cobranças, 2 = não)
    const choice = text.replace(/\D/g, '');
    if (choice === '1' || choice === '2') {
      const { getDueDigestPending, clearDueDigestPending } = await import(
        '../../infrastructure/cache/info-assistant-digest.store.js'
      );
      const pending = await getDueDigestPending(ctx.tenantId, senderPhone);
      if (pending) {
        await clearDueDigestPending(ctx.tenantId, senderPhone);
        if (choice === '2') {
          await this.reply(ctx, '👍 Nenhuma cobrança foi iniciada.');
          return true;
        }
        const companyIds = COBRANCA_COMPANY_DEFS.map((c) => c.id);
        const payload: PendingCobrancaPayload = {
          companyIds,
          companyLabels: companyLabelsFor(companyIds),
          dueToday: true,
        };
        const instances = await infoAssistantActionsService.listCobrancaInstances(ctx.tenantId);
        if (!instances.length) {
          await this.reply(ctx, infoAssistantActionsService.describeCobrancaInstances(instances));
          return true;
        }
        payload.instances = instances;
        await setPendingAction(ctx.tenantId, senderPhone, {
          kind: 'run_cobranca',
          tenantId: ctx.tenantId,
          phone: senderPhone,
          createdAt: new Date().toISOString(),
          step: 'pick_instance',
          payload,
        });
        await this.reply(ctx, infoAssistantActionsService.describeCobrancaInstances(instances));
        return true;
      }
    }

    // Menu de ações (1/2/3) — fora do digest
    if (/^[123]$/.test(text.trim())) {
      const menu = text.trim();
      if (menu === '1') {
        await this.beginCobrancaAction(ctx, senderPhone);
        return true;
      }
      if (menu === '2') {
        await setPendingAction(ctx.tenantId, senderPhone, {
          kind: 'create_user',
          tenantId: ctx.tenantId,
          phone: senderPhone,
          createdAt: new Date().toISOString(),
          step: 'collect',
          payload: {},
        });
        await this.reply(
          ctx,
          `Para *criar usuário*, envie em uma mensagem:\n` +
            `*Nome*, e-mail, senha e cargo\n\n` +
            `Ex.: João, joao@crm.com, Abc123!, atendente\n\n` +
            `Ou *cancelar*.`
        );
        return true;
      }
      await setPendingAction(ctx.tenantId, senderPhone, {
        kind: 'assign_connection',
        tenantId: ctx.tenantId,
        phone: senderPhone,
        createdAt: new Date().toISOString(),
        step: 'collect',
        payload: {},
      });
      await this.reply(
        ctx,
        `Para *atribuir conexão*, envie:\n` +
          `conexão + usuário\n\n` +
          `Ex.: Atribuir a conexão Atendimento ao usuário João\n\n` +
          `Ou *cancelar*.`
      );
      return true;
    }

    if (this.isGreetingOrHelp(text)) {
      const hour = Number(
        new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/Sao_Paulo',
          hour: 'numeric',
          hour12: false,
        })
          .formatToParts(new Date())
          .find((p) => p.type === 'hour')?.value ?? 12
      );
      const hi = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
      await this.reply(ctx, `${hi}! 👋\n\n${this.helpText()}`);
      return true;
    }

    const query = await this.parseQuery(text);
    if (query.intent === 'run_cobranca') {
      await this.beginCobrancaAction(ctx, senderPhone);
      return true;
    }
    if (query.intent === 'create_user') {
      await this.beginCreateUserAction(ctx, senderPhone, query);
      return true;
    }
    if (query.intent === 'assign_connection') {
      await this.beginAssignAction(ctx, senderPhone, query);
      return true;
    }
    if (query.intent === 'help' || query.intent === 'unknown' || (!query.cpf && !query.name)) {
      await this.reply(
        ctx,
        `Não entendi. Peça uma *consulta de cliente* (nome ou CPF) ou escolha uma *ação*.\n\n${this.helpText()}`
      );
      return true;
    }

    const service = getCobrancaSupabaseService();
    if (!service) {
      await this.reply(ctx, '⚠️ Bancos de cobrança indisponíveis no momento. Tente novamente em instantes.');
      return true;
    }

    const matches = await service.queryClientInfoReport({
      cpf: query.cpf,
      name: query.name,
    });

    if (!matches.length) {
      const who = query.cpf
        ? `CPF ${maskCpf(query.cpf)}`
        : query.name
          ? `nome "${query.name}"`
          : 'os dados informados';
      await this.reply(ctx, `Não encontrei cliente com ${who} nas empresas de cobrança.`);
      return true;
    }

    if (matches.length > 3 && query.name && !query.cpf) {
      const list = matches
        .slice(0, 8)
        .map(
          (m, i) =>
            `${i + 1}. *${m.clientName}* — CPF ${maskCpf(m.clientCpf)} (${m.companyLabel})`
        )
        .join('\n');
      await this.reply(
        ctx,
        `Encontrei *${matches.length}* clientes com esse nome.\nEnvie o *CPF* para eu filtrar:\n\n${list}`
      );
      return true;
    }

    const reportIntent =
      query.intent === 'loans' || query.intent === 'payments' || query.intent === 'address'
        ? query.intent
        : 'full_report';
    const reply = this.formatReport(matches, reportIntent);
    await this.reply(ctx, reply);
    return true;
  }

  private helpText(): string {
    return (
      `🤖 *Assistente Nexus*\n\n` +
      `*Consultas*\n` +
      `Envie o *nome* ou *CPF* do cliente para consultar.\n\n` +
      `*Ações*\n` +
      `1. Executar cobranças\n` +
      `2. Criar usuário\n` +
      `3. Atribuir conexão\n\n` +
      `Digite *1*, *2* ou *3* para começar.`
    );
  }

  private isGreetingOrHelp(text: string): boolean {
    const t = text.trim().toLowerCase();
    if (/o que voc[eê] faz/.test(t)) return true;
    return /^(oi+|ol[aá]|oie|hey|e a[ií]|bom dia|boa tarde|boa noite|help|ajuda|menu|\?|obrigad[oa]|valeu|ok|tudo bem|td bem)[\s!.?]*$/i.test(
      t
    );
  }

  async parseQuery(text: string): Promise<InfoAssistantQuery> {
    const rules = this.parseQueryRules(text);
    if (
      rules.intent === 'help' ||
      rules.intent === 'create_user' ||
      rules.intent === 'run_cobranca' ||
      rules.intent === 'assign_connection'
    ) {
      return rules;
    }

    if (this.looksLikeClientQuery(text) || rules.cpf || rules.name) {
      const fromOllama = await this.parseQueryWithOllama(text);
      if (fromOllama?.intent === 'create_user' || fromOllama?.intent === 'run_cobranca' || fromOllama?.intent === 'assign_connection') {
        return fromOllama;
      }
      if (fromOllama?.cpf || fromOllama?.name) {
        return {
          ...fromOllama,
          intent:
            fromOllama.intent === 'unknown' || fromOllama.intent === 'help'
              ? rules.intent
              : fromOllama.intent,
          raw: text,
        };
      }
    }

    return rules;
  }

  private looksLikeClientQuery(text: string): boolean {
    return /cliente|cpf|relat[oó]rio|endere[cç]o|pagamento|empr[eé]stimo|contrato|d[ií]vida|consulta/i.test(
      text
    );
  }

  private parseQueryRules(text: string): InfoAssistantQuery {
    const raw = text.trim();
    const lower = raw.toLowerCase();
    if (this.isGreetingOrHelp(raw)) {
      return { intent: 'help', raw };
    }
    const cpfMatch = raw.replace(/\D/g, '').match(/\d{11}/);
    let cpf: string | undefined;
    if (cpfMatch && isValidCpfDigits(cpfMatch[0])) {
      cpf = cpfMatch[0];
    }

    if (/cobran[cç]a|disparar cobran|execut(e|ar) as cobran/i.test(lower)) {
      const companies = matchCobrancaCompanies(raw);
      return {
        intent: 'run_cobranca',
        companies,
        dueToday: /hoje|venc(e|em) hoje|vencimento/i.test(lower),
        raw,
      };
    }
    if (/criar\s+usu[aá]rio|novo\s+usu[aá]rio|cadastrar\s+usu[aá]rio/i.test(lower)) {
      const email = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
      const passwordRaw = raw.match(/senha[:\s]+([^\s,;]+)/i)?.[1];
      const password = passwordRaw?.replace(/[.,;!?]+$/g, '');
      const afterCreate = raw.match(
        /(?:criar|novo|cadastrar)\s+usu[aá]rio\s+([^,\n]+?)(?:,|\s+e-?mail|\s+senha|\s+cargo|$)/i
      );
      const name =
        afterCreate?.[1]?.trim() ||
        raw.match(/(?:usu[aá]rio|nome)[:\s]+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s.'-]{1,60})/i)?.[1]?.trim();
      const roleRaw = raw.match(/cargo[:\s]+([A-Za-zÀ-ÿ]+)/i)?.[1];
      return {
        intent: 'create_user',
        userEmail: email?.toLowerCase(),
        userPassword: password,
        userName: name ? name.replace(/[.,;!?]+$/g, '').trim().slice(0, 80) : undefined,
        userRole: roleRaw?.replace(/[.,;!?]+$/g, ''),
        raw,
      };
    }
    if (/atribu(ir|a) conex|vincular conex/i.test(lower)) {
      const userName = raw.match(/usu[aá]rio[:\s]+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s.'-]{1,60})/i)?.[1];
      const instance = raw.match(/conex[aã]o[:\s]+(.+?)(?:\s+ao\s+usu[aá]rio|\s*$)/i)?.[1];
      return {
        intent: 'assign_connection',
        name: userName ? this.cleanNameCandidate(userName) : undefined,
        instanceNames: instance ? [instance.trim()] : [],
        raw,
      };
    }

    let intent: InfoAssistantIntent = 'full_report';
    if (/endere[cç]o|rua|bairro|cep/i.test(lower)) intent = 'address';
    else if (/pagamento/i.test(lower)) intent = 'payments';
    else if (/empr[eé]stimo|contrato|d[ií]vida/i.test(lower)) intent = 'loans';
    else if (/ajuda|help|menu/i.test(lower)) intent = 'help';

    let name: string | undefined;
    const namePatterns = [
      /cliente[a]?\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s.'-]{1,60})/i,
      /da\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s.'-]{1,60})/i,
      /do\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s.'-]{1,60})/i,
    ];
    for (const re of namePatterns) {
      const m = raw.match(re);
      if (m?.[1]) {
        name = this.cleanNameCandidate(m[1]);
        if (name) break;
      }
    }

    if (!name && !cpf && this.looksLikeClientQuery(raw)) {
      const tokens = raw
        .replace(/\d/g, ' ')
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !STOP_WORDS.has(t.toLowerCase()));
      if (tokens.length) name = this.cleanNameCandidate(tokens.join(' '));
    }

    if (!cpf && !name && intent !== 'help') intent = 'unknown';

    return { intent, cpf, name, raw };
  }

  private cleanNameCandidate(value: string): string | undefined {
    const cleaned = value
      .replace(/\b(com|cpf|relatorio|relatório|completo|ultimos|últimos|pagamentos|pagamento|emprestimos|empréstimos|endereco|endereço|bom dia|boa tarde|boa noite)\b/gi, ' ')
      .replace(/[^\p{L}\s.'-]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 2) return undefined;
    const lower = cleaned.toLowerCase();
    if (STOP_WORDS.has(lower)) return undefined;
    if (this.isGreetingOrHelp(cleaned)) return undefined;
    const meaningful = cleaned
      .split(/\s+/)
      .filter((t) => !STOP_WORDS.has(t.toLowerCase()));
    if (!meaningful.length) return undefined;
    return meaningful.join(' ').slice(0, 80);
  }

  private async parseQueryWithOllama(text: string): Promise<InfoAssistantQuery | null> {
    const parsed = await ollamaService.chatJson({
      timeoutMs: 5000,
      system:
        'Extraia dados de consulta de cliente no CRM Nexus. Responda SÓ JSON: ' +
        '{"action":"query_client","intent":"full_report|loans|payments|address","cpf":"11 digitos ou null","name":"nome do cliente ou null"}. ' +
        'name = apenas nome da pessoa. Nunca use saudação (boa tarde/bom dia). Sem cliente: name=null,cpf=null.',
      user: text,
    });
    if (!parsed) return null;
    return this.queryFromParsed(text, parsed);
  }

  private queryFromParsed(text: string, parsed: Record<string, unknown>): InfoAssistantQuery {
    const action = String(parsed.action || parsed.intent || 'unknown');
    const intentMap: Record<string, InfoAssistantIntent> = {
      query_client: 'full_report',
      run_cobranca: 'run_cobranca',
      create_user: 'create_user',
      assign_connection: 'assign_connection',
      help: 'help',
      unknown: 'unknown',
      full_report: 'full_report',
      loans: 'loans',
      payments: 'payments',
      address: 'address',
    };
    const intent = intentMap[action] || (intentMap[String(parsed.intent || '')] || 'unknown');
    const cpf = parsed.cpf ? normalizeCpf(String(parsed.cpf)) : undefined;
    const companiesRaw = Array.isArray(parsed.companies)
      ? (parsed.companies as unknown[]).map(String)
      : [];
    const instanceNames = Array.isArray(parsed.instance_names)
      ? (parsed.instance_names as unknown[]).map(String)
      : [];
    return {
      intent,
      cpf: cpf && isValidCpfDigits(cpf) ? cpf : undefined,
      name: typeof parsed.name === 'string' ? parsed.name.trim() || undefined : undefined,
      companies: matchCobrancaCompanies(companiesRaw.length ? companiesRaw : text),
      dueToday: Boolean(parsed.due_today) || /hoje|venc/i.test(text),
      userName: typeof parsed.user_name === 'string' ? parsed.user_name.trim() : undefined,
      userEmail: typeof parsed.user_email === 'string' ? parsed.user_email.trim().toLowerCase() : undefined,
      userPassword: typeof parsed.user_password === 'string' ? parsed.user_password : undefined,
      userRole: typeof parsed.user_role === 'string' ? parsed.user_role : undefined,
      instanceNames,
      raw: text,
    };
  }

  private async handlePendingAction(
    ctx: InfoAssistantInbound,
    senderPhone: string,
    text: string
  ): Promise<boolean> {
    const pending = await getPendingAction(ctx.tenantId, senderPhone);
    if (!pending) return false;

    const step = pending.step || 'confirm';

    if (/^(nao|não|cancelar)$/i.test(text.trim())) {
      await clearPendingAction(ctx.tenantId, senderPhone);
      await this.reply(ctx, '👍 Nenhuma alteração foi feita.');
      return true;
    }

    if (pending.kind === 'run_cobranca') {
      return this.handleCobrancaPending(ctx, senderPhone, text, pending, step);
    }

    if (step === 'collect') {
      if (pending.kind === 'create_user') {
        const query = this.parseQueryRules(
          /criar\s+usu[aá]rio/i.test(text) ? text : `criar usuário ${text}`
        );
        await clearPendingAction(ctx.tenantId, senderPhone);
        await this.beginCreateUserAction(ctx, senderPhone, query);
        return true;
      }
      if (pending.kind === 'assign_connection') {
        const query = this.parseQueryRules(
          /atribu/i.test(text) ? text : `atribuir a conexão ${text}`
        );
        await clearPendingAction(ctx.tenantId, senderPhone);
        await this.beginAssignAction(ctx, senderPhone, query);
        return true;
      }
    }

    if (!/^(sim|confirmar|ok|pode)$/i.test(text.trim()) && text.trim() !== '1') {
      await this.reply(ctx, 'Responda *sim* para confirmar a alteração ou *cancelar*.');
      return true;
    }

    await clearPendingAction(ctx.tenantId, senderPhone);
    try {
      if (pending.kind === 'create_user') {
        const message = await infoAssistantActionsService.createUserFromPayload(
          ctx.tenantId,
          pending.payload as PendingCreateUserPayload
        );
        await this.reply(ctx, message);
        return true;
      }
      const message = await infoAssistantActionsService.assignConnectionsFromPayload(
        ctx.tenantId,
        pending.payload as PendingAssignPayload
      );
      await this.reply(ctx, message);
    } catch (err) {
      await this.reply(ctx, `⚠️ ${err instanceof Error ? err.message : 'Falha ao executar a ação'}`);
    }
    return true;
  }

  private async goToCobrancaInstances(
    ctx: InfoAssistantInbound,
    senderPhone: string,
    pending: AssistantPendingAction,
    payload: PendingCobrancaPayload
  ): Promise<boolean> {
    const instances = await infoAssistantActionsService.listCobrancaInstances(ctx.tenantId);
    if (!instances.length) {
      await clearPendingAction(ctx.tenantId, senderPhone);
      await this.reply(ctx, infoAssistantActionsService.describeCobrancaInstances(instances));
      return true;
    }
    payload.instances = instances;
    await setPendingAction(ctx.tenantId, senderPhone, {
      ...pending,
      step: 'pick_instance',
      payload,
    });
    await this.reply(ctx, infoAssistantActionsService.describeCobrancaInstances(instances));
    return true;
  }

  private async handleCobrancaPending(
    ctx: InfoAssistantInbound,
    senderPhone: string,
    text: string,
    pending: AssistantPendingAction,
    step: string
  ): Promise<boolean> {
    const payload = pending.payload as PendingCobrancaPayload;

    if (step === 'pick_companies') {
      const picked = parseCompanyMenuChoices(text, COBRANCA_COMPANY_DEFS.length);
      if (!picked) {
        await this.reply(ctx, infoAssistantActionsService.describeCobrancaCompanies());
        return true;
      }
      const companyIds =
        picked === 'all'
          ? COBRANCA_COMPANY_DEFS.map((c) => c.id)
          : picked.map((n) => COBRANCA_COMPANY_DEFS[n - 1].id);
      payload.companyIds = companyIds;
      payload.companyLabels = companyLabelsFor(companyIds);
      await setPendingAction(ctx.tenantId, senderPhone, {
        ...pending,
        step: 'pick_period',
        payload,
      });
      await this.reply(ctx, infoAssistantActionsService.describeCobrancaPeriod());
      return true;
    }

    if (step === 'pick_period') {
      const choice = parseMenuChoice(text, 2);
      if (!choice) {
        await this.reply(ctx, infoAssistantActionsService.describeCobrancaPeriod());
        return true;
      }
      if (choice === 1) {
        payload.dueToday = true;
        payload.dateFrom = undefined;
        payload.dateTo = undefined;
        return this.goToCobrancaInstances(ctx, senderPhone, pending, payload);
      }
      payload.dueToday = false;
      await setPendingAction(ctx.tenantId, senderPhone, {
        ...pending,
        step: 'pick_date_from',
        payload,
      });
      await this.reply(
        ctx,
        `Informe a *data início* do vencimento (ex: *01/09/2026*) ou *cancelar*.`
      );
      return true;
    }

    if (step === 'pick_date_from') {
      const dateFrom = parseBrazilDate(text);
      if (!dateFrom) {
        await this.reply(ctx, 'Data inválida. Use *DD/MM/AAAA* (ex: *01/09/2026*) ou *cancelar*.');
        return true;
      }
      payload.dateFrom = dateFrom;
      await setPendingAction(ctx.tenantId, senderPhone, {
        ...pending,
        step: 'pick_date_to',
        payload,
      });
      await this.reply(
        ctx,
        `Informe a *data fim* do vencimento (ex: *05/09/2026*) ou *cancelar*.`
      );
      return true;
    }

    if (step === 'pick_date_to') {
      const dateTo = parseBrazilDate(text);
      if (!dateTo) {
        await this.reply(ctx, 'Data inválida. Use *DD/MM/AAAA* (ex: *05/09/2026*) ou *cancelar*.');
        return true;
      }
      if (payload.dateFrom && dateTo < payload.dateFrom) {
        await this.reply(ctx, 'A data fim deve ser igual ou posterior à data início.');
        return true;
      }
      payload.dateTo = dateTo;
      payload.dueToday = false;
      return this.goToCobrancaInstances(ctx, senderPhone, pending, payload);
    }

    if (step === 'confirm') {
      if (!/^(sim|confirmar|ok|pode)$/i.test(text.trim()) && text.trim() !== '1') {
        await this.reply(ctx, 'Responda *sim* para continuar ou *cancelar*.');
        return true;
      }
      return this.goToCobrancaInstances(ctx, senderPhone, pending, payload);
    }

    if (step === 'pick_instance') {
      const instances = payload.instances || [];
      const choice = parseMenuChoice(text, instances.length);
      if (!choice) {
        await this.reply(
          ctx,
          `Digite um número de *1* a *${instances.length}* da conexão, ou *cancelar*.`
        );
        return true;
      }
      const selected = instances[choice - 1];
      if (selected.status !== 'connected') {
        await this.reply(
          ctx,
          `A conexão *${selected.name}* não está conectada. Escolha outra (🟢) ou *cancelar*.`
        );
        return true;
      }
      let templates;
      try {
        templates = await infoAssistantActionsService.listTemplatesForInstance(
          ctx.tenantId,
          selected.id
        );
      } catch (err) {
        await clearPendingAction(ctx.tenantId, senderPhone);
        await this.reply(ctx, `⚠️ ${err instanceof Error ? err.message : 'Erro ao listar templates'}`);
        return true;
      }
      if (!templates.length) {
        await clearPendingAction(ctx.tenantId, senderPhone);
        await this.reply(
          ctx,
          infoAssistantActionsService.describeCobrancaTemplates(templates, selected.name)
        );
        return true;
      }
      payload.instanceId = selected.id;
      payload.instanceName = selected.name;
      payload.templates = templates;
      await setPendingAction(ctx.tenantId, senderPhone, {
        ...pending,
        step: 'pick_template',
        payload,
      });
      await this.reply(
        ctx,
        infoAssistantActionsService.describeCobrancaTemplates(templates, selected.name)
      );
      return true;
    }

    if (step === 'pick_template') {
      const templates = payload.templates || [];
      const choice = parseMenuChoice(text, templates.length);
      if (!choice) {
        await this.reply(
          ctx,
          `Digite um número de *1* a *${templates.length}* do template, ou *cancelar*.`
        );
        return true;
      }
      const selected = templates[choice - 1];
      payload.templateName = selected.name;
      payload.templateLanguage = selected.language;
      await setPendingAction(ctx.tenantId, senderPhone, {
        ...pending,
        step: 'schedule',
        payload,
      });
      await this.reply(ctx, infoAssistantActionsService.describeCobrancaWhen(payload));
      return true;
    }

    if (step === 'schedule') {
      const decision = parseStartDecision(text);
      if (!decision) {
        await this.reply(ctx, 'Responda *agora*, um horário (ex: *14:00*) ou *cancelar*.');
        return true;
      }
      if (decision.kind === 'cancel') {
        await clearPendingAction(ctx.tenantId, senderPhone);
        await this.reply(ctx, '👍 Nenhuma cobrança foi iniciada.');
        return true;
      }
      await clearPendingAction(ctx.tenantId, senderPhone);
      if (decision.kind === 'now') {
        const result = await infoAssistantActionsService.startCobranca({
          assistantTenantId: ctx.tenantId,
          companyIds: payload.companyIds,
          dueToday: payload.dueToday,
          dateFrom: payload.dateFrom,
          dateTo: payload.dateTo,
          instanceId: payload.instanceId,
          templateName: payload.templateName,
          templateLanguage: payload.templateLanguage,
        });
        await this.reply(ctx, result.message);
        return true;
      }
      const message = await infoAssistantActionsService.scheduleCobranca({
        assistantTenantId: ctx.tenantId,
        notifyInstanceId: ctx.instanceId,
        notifyPhone: senderPhone,
        companyIds: payload.companyIds,
        dueToday: payload.dueToday,
        dateFrom: payload.dateFrom,
        dateTo: payload.dateTo,
        hour: decision.hour ?? 8,
        instanceId: payload.instanceId,
        templateName: payload.templateName,
        templateLanguage: payload.templateLanguage,
      });
      await this.reply(ctx, message);
      return true;
    }

    await clearPendingAction(ctx.tenantId, senderPhone);
    await this.reply(ctx, 'Fluxo de cobrança inválido. Digite *menu* para recomeçar.');
    return true;
  }

  private async beginCobrancaAction(ctx: InfoAssistantInbound, senderPhone: string) {
    const payload: PendingCobrancaPayload = {
      companyIds: [],
      companyLabels: [],
      dueToday: true,
    };
    await setPendingAction(ctx.tenantId, senderPhone, {
      kind: 'run_cobranca',
      tenantId: ctx.tenantId,
      phone: senderPhone,
      createdAt: new Date().toISOString(),
      step: 'pick_companies',
      payload,
    });
    await this.reply(ctx, infoAssistantActionsService.describeCobrancaCompanies());
  }

  private async beginCreateUserAction(
    ctx: InfoAssistantInbound,
    senderPhone: string,
    query: InfoAssistantQuery
  ) {
    if (!query.userName || !query.userEmail) {
      await this.reply(
        ctx,
        'Para criar o usuário envie: *criar usuário Nome, e-mail x@y.com, senha ****, cargo atendente*.'
      );
      return;
    }
    const password =
      query.userPassword || `Nexus${Math.random().toString(36).slice(2, 8)}!`;
    const payload: PendingCreateUserPayload = {
      name: query.userName,
      email: query.userEmail,
      password,
      role: parseAssistantRole(query.userRole),
      phone: query.userPhone,
    };
    await setPendingAction(ctx.tenantId, senderPhone, {
      kind: 'create_user',
      tenantId: ctx.tenantId,
      phone: senderPhone,
      createdAt: new Date().toISOString(),
      step: 'confirm',
      payload,
    });
    await this.reply(
      ctx,
      `⚠️ *Confirme a alteração*\n\nVou criar o usuário:\n• *${payload.name}*\n• ${payload.email}\n• cargo *${payload.role}*\n\nDigite *sim* para confirmar ou *cancelar*.`
    );
  }

  private async beginAssignAction(
    ctx: InfoAssistantInbound,
    senderPhone: string,
    query: InfoAssistantQuery
  ) {
    const who = query.name || query.userName;
    if (!who || !query.instanceNames?.length) {
      await this.reply(
        ctx,
        'Para atribuir conexão envie: *atribuir a conexão NomeDaConexão ao usuário Nome*.'
      );
      return;
    }
    const user = await infoAssistantActionsService.resolveUser(ctx.tenantId, who);
    if (!user) {
      await this.reply(ctx, `Não encontrei o usuário *${who}*.`);
      return;
    }
    const instances = await infoAssistantActionsService.resolveInstances(
      ctx.tenantId,
      query.instanceNames
    );
    if (!instances.length) {
      await this.reply(
        ctx,
        `Não encontrei a conexão *${query.instanceNames.join(', ')}*.`
      );
      return;
    }
    const payload: PendingAssignPayload = {
      userId: String(user.id),
      userName: String((user as Record<string, unknown>).name || who),
      instanceIds: instances.map((i) => i.id),
      instanceNames: instances.map((i) => i.name),
    };
    await setPendingAction(ctx.tenantId, senderPhone, {
      kind: 'assign_connection',
      tenantId: ctx.tenantId,
      phone: senderPhone,
      createdAt: new Date().toISOString(),
      step: 'confirm',
      payload,
    });
    await this.reply(
      ctx,
      `⚠️ *Confirme a alteração*\n\nVou atribuir a *${payload.userName}*:\n${payload.instanceNames
        .map((n) => `• ${n}`)
        .join('\n')}\n\nDigite *sim* para confirmar ou *cancelar*.`
    );
  }

  private async parseQueryWithOpenAI(text: string): Promise<InfoAssistantQuery | null> {
    if (!config.openai.apiKey) return null;
    try {
      const openai = new OpenAI({ apiKey: config.openai.apiKey });
      const completion = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Você extrai intenções do assistente Nexus. Responda só JSON: ' +
              '{"action":"query_client|run_cobranca|create_user|assign_connection|help|unknown",' +
              '"intent":"full_report|loans|payments|address|help|unknown","cpf":"11 digitos ou null","name":"nome ou null",' +
              '"companies":[],"due_today":false,"user_name":null,"user_email":null,"user_password":null,"user_role":null,"instance_names":[]}',
          },
          { role: 'user', content: text },
        ],
      });
      const content = completion.choices[0]?.message?.content;
      if (!content) return null;
      const parsed = JSON.parse(content) as Record<string, unknown>;
      return this.queryFromParsed(text, parsed);
    } catch (err) {
      console.warn('[InfoAssistant] OpenAI parse falhou:', err instanceof Error ? err.message : err);
      return null;
    }
  }

  private formatReport(matches: InfoClientMatch[], intent: InfoAssistantIntent): string {
    const chunks: string[] = [];

    for (const m of matches.slice(0, 3)) {
      const header = [
        `👤 *${m.clientName}*`,
        `Empresa: ${m.companyLabel}`,
        `CPF: ${maskCpf(m.clientCpf)}`,
        m.phone ? `Tel: ${m.phone}` : null,
      ]
        .filter(Boolean)
        .join('\n');

      chunks.push(header);

      if (intent === 'address' || intent === 'full_report') {
        chunks.push(`📍 Endereço: ${m.address || 'não cadastrado no sistema de cobrança'}`);
      }

      if (intent === 'loans' || intent === 'full_report') {
        if (!m.loans.length) {
          chunks.push('📄 Empréstimos: nenhum encontrado');
        } else {
          const loanLines = m.loans.slice(0, 6).map((loan, i) => {
            const tag = loan.isOpen ? '🟢 aberto' : '⚪';
            return (
              `${i + 1}. ${tag} Venc. ${formatDateBr(loan.dueDate)} · ${loan.status}\n` +
              `   Total: ${formatCurrencyBr(loan.totalDue)} (capital ${formatCurrencyBr(loan.capital)} + aluguel ${formatCurrencyBr(loan.interest)} + multa ${formatCurrencyBr(loan.fine)})`
            );
          });
          chunks.push(`📄 *Empréstimos* (${m.loans.length}):\n${loanLines.join('\n')}`);
        }
      }

      if (intent === 'payments' || intent === 'full_report') {
        if (!m.payments.length) {
          chunks.push('💳 Pagamentos: nenhum registrado');
        } else {
          const payLines = m.payments.slice(0, 10).map((p, i) => {
            const label = formatPaymentTypeLabel(p.paymentType);
            const tipo = label ? ` (${label})` : '';
            return `${i + 1}. ${formatDateTimeBr(p.createdAt)} — ${formatCurrencyBr(p.amount)}${tipo}`;
          });
          chunks.push(`💳 *Últimos pagamentos*:\n${payLines.join('\n')}`);
        }
      }

      chunks.push('────────');
    }

    if (matches.length > 3) {
      chunks.push(`… e mais ${matches.length - 3} resultado(s). Envie o CPF para refinar.`);
    }

    return chunks.join('\n\n').replace(/\n────────$/, '').trim();
  }

  private async reply(ctx: InfoAssistantInbound, text: string) {
    await this.sendTextToPhone({
      tenantId: ctx.tenantId,
      instanceId: ctx.instanceId,
      conversationId: ctx.conversationId,
      phone: '', // resolvido pela conversa
      text,
      preferConversationId: ctx.conversationId,
    });
  }

  /**
   * Envia texto pelo canal da conexão (Evolution / Cloud / Datacrazy),
   * criando conversa se necessário.
   */
  async sendTextToPhone(params: {
    tenantId: string;
    instanceId: string;
    phone: string;
    text: string;
    conversationId?: string;
    preferConversationId?: string;
  }) {
    const { data: instance } = await this.db
      .from('whatsapp_instances')
      .select('id, instance_name, integration_type, settings, phone_number, status')
      .eq('id', params.instanceId)
      .eq('tenant_id', params.tenantId)
      .single();

    if (!instance?.instance_name) throw new Error('Conexão WhatsApp do assistente não encontrada');

    let conversationId = params.preferConversationId || params.conversationId;
    let remoteJid: string | undefined;
    let contactPhone = normalizePhone(params.phone);

    if (conversationId) {
      const { data: conversation } = await this.db
        .from('conversations')
        .select('id, remote_jid, contact_phone')
        .eq('id', conversationId)
        .maybeSingle();
      if (conversation) {
        remoteJid = conversation.remote_jid as string;
        contactPhone =
          normalizePhone(conversation.contact_phone as string) || contactPhone;
      } else {
        conversationId = undefined;
      }
    }

    if (!conversationId) {
      if (!contactPhone) throw new Error('Telefone inválido para envio do assistente');
      remoteJid = buildPersonalRemoteJid(contactPhone);
      const { data: existing } = await this.db
        .from('conversations')
        .select('id, remote_jid, contact_phone')
        .eq('tenant_id', params.tenantId)
        .eq('instance_id', params.instanceId)
        .eq('remote_jid', remoteJid)
        .maybeSingle();

      if (existing) {
        conversationId = existing.id as string;
      } else {
        const now = new Date().toISOString();
        const { data: created, error } = await this.db
          .from('conversations')
          .insert({
            tenant_id: params.tenantId,
            instance_id: params.instanceId,
            remote_jid: remoteJid,
            contact_phone: contactPhone,
            contact_name: contactPhone,
            status: 'open',
            last_message_at: now,
            last_message_preview: params.text.slice(0, 120),
            unread_count: 0,
          })
          .select('id')
          .single();
        if (error || !created) throw new Error(error?.message || 'Erro ao criar conversa');
        conversationId = created.id as string;
      }
    }

    const integrationType = getIntegrationType(instance);
    let externalId: string | undefined;

    try {
      if (integrationType === 'datacrazy') {
        const { datacrazyWhatsappService } = await import('./datacrazy-whatsapp.service.js');
        await datacrazyWhatsappService.sendText({
          tenantId: params.tenantId,
          conversationId: conversationId!,
          instanceId: params.instanceId,
          remoteJid: remoteJid!,
          content: params.text,
          userId: null,
        });
        return;
      }

      if (integrationType === 'whatsapp-cloud') {
        let metaCreds: { accessToken: string; phoneNumberId: string } | undefined;
        const settings = (instance.settings || {}) as Record<string, unknown>;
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
        const metaResult = await sendMetaTextMessage(contactPhone, params.text, metaCreds);
        externalId = metaResult.messageId;
      } else {
        const result = (await evolutionApi.sendText(
          instance.instance_name,
          contactPhone || resolveSendRecipient(remoteJid || ''),
          params.text
        )) as { key?: { id?: string } };
        externalId = result?.key?.id;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (isMetaAuthError(msg)) throw new Error(metaAuthErrorMessage());
      throw err;
    }

    const now = new Date().toISOString();
    await this.db.from('messages').insert({
      tenant_id: params.tenantId,
      conversation_id: conversationId,
      instance_id: params.instanceId,
      external_id: externalId,
      direction: 'outbound',
      type: 'text',
      content: params.text,
      status: 'sent',
      metadata: { info_assistant: true },
    });

    await this.db
      .from('conversations')
      .update({
        last_message_at: now,
        last_message_preview: params.text.slice(0, 120),
        updated_at: now,
      })
      .eq('id', conversationId);
  }
}

export const infoAssistantService = new InfoAssistantService();
