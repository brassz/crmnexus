import { randomBytes } from 'crypto';
import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { COBRANCA_COMPANY_DEFS } from '../../shared/constants/cobranca-companies.js';
import { todayBrazil } from '../../infrastructure/cobranca/date-brazil.js';
import type { UserRole } from '../../shared/types/index.js';
import {
  listMessageTemplates,
  listMessageTemplatesForInstance,
  listMessageTemplatesWithCredentials,
  type MetaTemplate,
} from '../../infrastructure/meta/meta-cloud.service.js';
import { cobrancaDispatchService } from './cobranca-dispatch.service.js';
import { userService } from './user.service.js';
import { workspaceService } from './workspace.service.js';
import { getIntegrationType } from './whatsapp-access.service.js';
import { resolveDatacrazyMetaCredentials } from './datacrazy-meta-credentials.js';
import {
  addScheduledCobranca,
  listScheduledCobrancas,
  removeScheduledCobranca,
  type CobrancaInstanceOption,
  type CobrancaTemplateOption,
  type PendingAssignPayload,
  type PendingCobrancaPayload,
  type PendingCreateUserPayload,
  type ScheduledCobrancaJob,
} from '../../infrastructure/cache/info-assistant-actions.store.js';

const ROLE_ALIASES: Record<string, UserRole> = {
  admin: 'admin',
  administrador: 'admin',
  gerente: 'manager',
  manager: 'manager',
  atendente: 'attendant',
  attendant: 'attendant',
  financeiro: 'financial',
  financial: 'financial',
  marketing: 'marketing',
};

function normalizeKey(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function matchCobrancaCompanies(raw: string | string[] | null | undefined): string[] {
  const text = Array.isArray(raw) ? raw.join(' ') : String(raw || '');
  const key = normalizeKey(text);
  if (!key) return [];
  if (/\btodas\b|\btodos\b|todas as empresas|todas empresas/.test(key)) {
    return COBRANCA_COMPANY_DEFS.map((c) => c.id);
  }
  const ids: string[] = [];
  for (const company of COBRANCA_COMPANY_DEFS) {
    const label = normalizeKey(company.label);
    const brand = normalizeKey(company.brand);
    const aliases = [
      label,
      brand,
      label.replace(/ cred$/, ''),
      ...brand.split('/').map((p) => p.trim()).filter(Boolean),
      company.id,
    ].filter((a) => a && a.length >= 4 && a !== 'cred');
    if (aliases.some((alias) => key.includes(alias))) {
      ids.push(company.id);
      continue;
    }
    // Tokens significativos — "cred" sozinho casa todas as empresas
    const tokens = label.split(' ').filter((t) => t.length >= 4 && t !== 'cred');
    if (tokens.some((token) => key.includes(token))) ids.push(company.id);
  }
  return [...new Set(ids)];
}

export function companyLabelsFor(ids: string[]): string[] {
  return ids.map((id) => COBRANCA_COMPANY_DEFS.find((c) => c.id === id)?.label || id);
}

export function allCobrancaCompanyIds(): string[] {
  return COBRANCA_COMPANY_DEFS.map((c) => c.id);
}

export function parseAssistantRole(raw?: string | null): UserRole {
  const key = normalizeKey(raw || 'atendente');
  return ROLE_ALIASES[key] || 'attendant';
}

export function parseStartDecision(text: string): { kind: 'now' | 'cancel' | 'hour'; hour?: number } | null {
  const trimmed = text.trim().toLowerCase();
  if (/^(agora|agora mesmo|iniciar agora|sim agora|pode iniciar|iniciar)$/i.test(trimmed)) {
    return { kind: 'now' };
  }
  if (/^(nao|não|cancelar|cancela)$/i.test(trimmed)) {
    return { kind: 'cancel' };
  }
  if (/^\d{1,2}$/.test(trimmed)) return null;
  const withMin = trimmed.match(/\b(\d{1,2})\s*:\s*(\d{2})\b/);
  if (withMin) {
    const hour = Number(withMin[1]);
    if (!Number.isFinite(hour) || hour < 0 || hour > 23) return null;
    return { kind: 'hour', hour };
  }
  const match = trimmed.match(/\b(\d{1,2})\s*h\b/);
  if (!match) return null;
  const hour = Number(match[1]);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return null;
  return { kind: 'hour', hour };
}

export function parseMenuChoice(text: string, max: number): number | null {
  const digits = text.trim().replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  if (!Number.isFinite(n) || n < 1 || n > max) return null;
  return n;
}

/** Seleção múltipla: "1,2,3", "1 2", "todas" */
export function parseCompanyMenuChoices(text: string, companyCount: number): number[] | 'all' | null {
  const trimmed = text.trim().toLowerCase();
  if (/^(todas|todos|tudo)$/i.test(trimmed)) return 'all';
  const allOption = companyCount + 1;
  const parts = trimmed.split(/[\s,.;+/e]+/).filter(Boolean);
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) continue;
    const n = Number(part);
    if (n === allOption) return 'all';
    if (n >= 1 && n <= companyCount) nums.push(n);
  }
  if (!nums.length) return null;
  return [...new Set(nums)];
}

/** Aceita DD/MM/YYYY, DD-MM-YYYY ou YYYY-MM-DD → YYYY-MM-DD */
export function parseBrazilDate(text: string): string | null {
  const t = text.trim();
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const br = t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (!br) return null;
  const d = Number(br[1]);
  const m = Number(br[2]);
  const y = Number(br[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function formatDateBr(iso: string): string {
  const [y, m, d] = iso.split('-');
  if (!y || !m || !d) return iso;
  return `${d}/${m}/${y}`;
}

export function cobrancaFilterLabel(payload: {
  dueToday: boolean;
  dateFrom?: string;
  dateTo?: string;
}): string {
  if (payload.dateFrom && payload.dateTo) {
    return `vencimentos de *${formatDateBr(payload.dateFrom)}* a *${formatDateBr(payload.dateTo)}*`;
  }
  if (payload.dueToday) return 'vencimentos de *hoje*';
  return 'lista padrão';
}

export class InfoAssistantActionsService {
  private db = getSupabaseAdmin();

  async resolveCobrancaTenantId(currentTenantId: string): Promise<string> {
    try {
      const nexus20 = await workspaceService.ensureNexus20Tenant();
      return nexus20.id;
    } catch (err) {
      console.warn('[InfoAssistant] Nexus 2.0 indisponível, usando tenant atual:', err);
      return currentTenantId;
    }
  }

  private async findCobrancaAutomation(cobrancaTenantId: string) {
    const automations = await cobrancaDispatchService.findActiveCobrancaAutomations();
    return (
      automations.find((a) => a.tenant_id === cobrancaTenantId && a.is_active) ||
      automations.find((a) => a.tenant_id === cobrancaTenantId) ||
      null
    );
  }

  async listCobrancaInstances(assistantTenantId: string): Promise<CobrancaInstanceOption[]> {
    const cobrancaTenantId = await this.resolveCobrancaTenantId(assistantTenantId);
    const { data } = await this.db
      .from('whatsapp_instances')
      .select('id, name, instance_name, status, integration_type')
      .eq('tenant_id', cobrancaTenantId)
      .order('name', { ascending: true });

    return (data || []).map((row) => ({
      id: row.id as string,
      name: String(row.name || row.instance_name || 'Conexão'),
      status: String(row.status || 'unknown'),
    }));
  }

  async listTemplatesForInstance(
    assistantTenantId: string,
    instanceId: string
  ): Promise<CobrancaTemplateOption[]> {
    const cobrancaTenantId = await this.resolveCobrancaTenantId(assistantTenantId);
    const { data: instance } = await this.db
      .from('whatsapp_instances')
      .select('id, instance_name, integration_type, settings, status')
      .eq('tenant_id', cobrancaTenantId)
      .eq('id', instanceId)
      .maybeSingle();

    if (!instance) throw new Error('Conexão não encontrada no Nexus 2.0');

    let templates: MetaTemplate[] = [];
    const integration = getIntegrationType({
      integration_type: instance.integration_type as string | null,
      settings: (instance.settings as Record<string, unknown> | null) ?? null,
    });

    try {
      if (integration === 'datacrazy') {
        const creds = await resolveDatacrazyMetaCredentials({
          settings: (instance.settings as Record<string, unknown> | null) ?? null,
        });
        if (creds) {
          templates = await listMessageTemplatesWithCredentials({
            accessToken: creds.accessToken,
            wabaId: creds.wabaId,
          });
        }
      } else if (integration === 'whatsapp-cloud') {
        templates = await listMessageTemplatesForInstance(String(instance.instance_name));
      }
    } catch (err) {
      console.warn('[InfoAssistant] templates instância:', err instanceof Error ? err.message : err);
    }

    if (!templates.length) {
      try {
        templates = await listMessageTemplates();
      } catch {
        /* ignore */
      }
    }

    const approved = templates.filter((t) => {
      const status = String((t as { status?: string }).status || 'APPROVED').toUpperCase();
      return status === 'APPROVED' || status === '';
    });

    const uniq = new Map<string, CobrancaTemplateOption>();
    for (const t of approved.length ? approved : templates) {
      const key = `${t.name}|${t.language}`;
      if (!uniq.has(key)) {
        uniq.set(key, { name: t.name, language: t.language || 'pt_BR' });
      }
    }
    return [...uniq.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  async startCobranca(params: {
    assistantTenantId: string;
    companyIds: string[];
    dueToday: boolean;
    dateFrom?: string;
    dateTo?: string;
    instanceId?: string;
    templateName?: string;
    templateLanguage?: string;
  }): Promise<{ started: boolean; message: string }> {
    const cobrancaTenantId = await this.resolveCobrancaTenantId(params.assistantTenantId);
    const automation = await this.findCobrancaAutomation(cobrancaTenantId);
    if (!automation) {
      return {
        started: false,
        message:
          'Não encontrei a automação de cobrança 24h ativa no *Nexus 2.0*. Ative em Automações.',
      };
    }

    const companyIds = params.companyIds.length
      ? params.companyIds
      : COBRANCA_COMPANY_DEFS.map((c) => c.id);
    const labels = companyLabelsFor(companyIds);

    const hasRange = Boolean(params.dateFrom && params.dateTo);
    const filter = hasRange
      ? { date_from: params.dateFrom, date_to: params.dateTo }
      : params.dueToday
        ? { due_today: true }
        : undefined;

    await cobrancaDispatchService.startAutomation(cobrancaTenantId, automation.id, {
      companyIds,
      filter,
      skipDuplicates: true,
      unpaidTodayOnly: params.dueToday && !hasRange,
      instanceId: params.instanceId,
      templateName: params.templateName,
      templateLanguage: params.templateLanguage,
    });

    return {
      started: true,
      message:
        `✅ *Confirmação — cobrança iniciada*\n\n` +
        `Acessei o *Nexus 2.0* e o disparo foi iniciado.\n` +
        `• Empresas: *${labels.join(' e ')}*\n` +
        `• Filtro: ${cobrancaFilterLabel(params)}\n` +
        (params.instanceId ? `• Conexão selecionada\n` : '') +
        (params.templateName ? `• Template: *${params.templateName}*\n` : '') +
        `\nAcompanhe o progresso no painel do CRM.`,
    };
  }

  async scheduleCobranca(params: {
    assistantTenantId: string;
    notifyInstanceId: string;
    notifyPhone: string;
    companyIds: string[];
    dueToday: boolean;
    dateFrom?: string;
    dateTo?: string;
    hour: number;
    instanceId?: string;
    templateName?: string;
    templateLanguage?: string;
  }): Promise<string> {
    const cobrancaTenantId = await this.resolveCobrancaTenantId(params.assistantTenantId);
    const labels = companyLabelsFor(params.companyIds);
    const nowHour = Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Sao_Paulo',
        hour: 'numeric',
        hour12: false,
      })
        .formatToParts(new Date())
        .find((p) => p.type === 'hour')?.value ?? 0
    );
    let runDate = todayBrazil();
    if (params.hour <= nowHour) {
      const [y, m, d] = runDate.split('-').map(Number);
      const next = new Date(Date.UTC(y, m - 1, d + 1));
      runDate = next.toISOString().slice(0, 10);
    }

    const job: ScheduledCobrancaJob = {
      id: randomBytes(8).toString('hex'),
      tenantId: params.assistantTenantId,
      cobrancaTenantId,
      notifyInstanceId: params.notifyInstanceId,
      notifyPhone: params.notifyPhone,
      companyIds: params.companyIds,
      companyLabels: labels,
      dueToday: params.dueToday,
      dateFrom: params.dateFrom,
      dateTo: params.dateTo,
      instanceId: params.instanceId,
      templateName: params.templateName,
      templateLanguage: params.templateLanguage,
      runHour: params.hour,
      runDate,
      createdAt: new Date().toISOString(),
    };
    await addScheduledCobranca(job);
    const hourLabel = `${String(params.hour).padStart(2, '0')}:00`;
    const dateLabel = runDate === todayBrazil() ? 'hoje' : 'amanhã';
    return (
      `✅ *Confirmação — cobrança agendada*\n\n` +
      `O disparo no *Nexus 2.0* ficou marcado para *${hourLabel}* (${dateLabel}, Brasília).\n` +
      `• Empresas: *${labels.join(' e ')}*\n` +
      `• Filtro: ${cobrancaFilterLabel(params)}\n` +
      (params.templateName ? `• Template: *${params.templateName}*\n` : '') +
      `\nQuando iniciar, você recebe outra confirmação aqui.`
    );
  }

  async processDueSchedules(hourBrazil: number): Promise<
    Array<{ job: ScheduledCobrancaJob; message: string }>
  > {
    const jobs = await listScheduledCobrancas();
    const today = todayBrazil();
    const done: Array<{ job: ScheduledCobrancaJob; message: string }> = [];
    for (const job of jobs) {
      if (job.runDate !== today || job.runHour !== hourBrazil) continue;
      await removeScheduledCobranca(job.id);
      try {
        const result = await this.startCobranca({
          assistantTenantId: job.tenantId,
          companyIds: job.companyIds,
          dueToday: job.dueToday,
          dateFrom: job.dateFrom,
          dateTo: job.dateTo,
          instanceId: job.instanceId,
          templateName: job.templateName,
          templateLanguage: job.templateLanguage,
        });
        done.push({ job, message: result.message });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('[InfoAssistant] schedule failed', job.id, msg);
        done.push({ job, message: `⚠️ Não consegui iniciar a cobrança agendada: ${msg}` });
      }
    }
    return done;
  }

  async createUserFromPayload(
    tenantId: string,
    payload: PendingCreateUserPayload
  ): Promise<string> {
    const adminId = await this.firstAdminId(tenantId);
    const nexus20 = await workspaceService.ensureNexus20Tenant().catch(() => null);
    const workspaceIds = [...new Set([tenantId, nexus20?.id].filter(Boolean) as string[])];
    const user = await userService.createEmployee(tenantId, adminId, {
      name: payload.name,
      email: payload.email,
      password: payload.password,
      phone: payload.phone,
      role: parseAssistantRole(payload.role),
      workspace_ids: workspaceIds,
    });
    return (
      `✅ *Confirmação — usuário criado*\n\n` +
      `• Nome: *${user.name}*\n` +
      `• E-mail: *${user.email}*\n` +
      `• Cargo: *${user.role}*\n` +
      `• Senha: \`${payload.password}\`\n` +
      `• Workspaces: Nexus CRM` +
      (nexus20 ? ' + Nexus 2.0' : '')
    );
  }

  async assignConnectionsFromPayload(
    tenantId: string,
    payload: PendingAssignPayload
  ): Promise<string> {
    const adminId = await this.firstAdminId(tenantId);
    await userService.setInstanceAssignments(tenantId, payload.userId, payload.instanceIds, adminId);
    return (
      `✅ *Confirmação — conexões atribuídas*\n\n` +
      `Usuário: *${payload.userName}*\n` +
      payload.instanceNames.map((name) => `• ${name}`).join('\n')
    );
  }

  async resolveUser(tenantId: string, query: string) {
    const employees = (await userService.listEmployees(tenantId)) as Array<
      Record<string, unknown>
    >;
    const key = normalizeKey(query);
    if (!key) return null;
    return (
      employees.find((u) => normalizeKey(String(u.email || '')) === key) ||
      employees.find((u) => normalizeKey(String(u.name || '')).includes(key)) ||
      employees.find((u) => key.includes(normalizeKey(String(u.name || '')))) ||
      null
    );
  }

  async resolveInstances(tenantId: string, names: string[]) {
    const { data } = await this.db
      .from('whatsapp_instances')
      .select('id, name, instance_name')
      .eq('tenant_id', tenantId);
    const rows = data || [];
    const matched: Array<{ id: string; name: string }> = [];
    for (const raw of names) {
      const key = normalizeKey(raw);
      if (!key) continue;
      const found = rows.find((row) => {
        const n = normalizeKey(String(row.name || ''));
        const slug = normalizeKey(String(row.instance_name || ''));
        return n.includes(key) || slug.includes(key) || key.includes(n) || key.includes(slug);
      });
      if (found) matched.push({ id: found.id as string, name: String(found.name || found.instance_name) });
    }
    return matched;
  }

  private async firstAdminId(tenantId: string): Promise<string> {
    const { data } = await this.db
      .from('users')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('role', 'admin')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();
    if (!data?.id) throw new Error('Nenhum administrador ativo para executar a ação');
    return data.id as string;
  }

  describeCobrancaConfirm(payload: PendingCobrancaPayload): string {
    const labels = payload.companyLabels.length
      ? payload.companyLabels.join(' e ')
      : 'todas as empresas';
    return (
      `⚠️ *Confirme a alteração*\n\n` +
      `Vou acessar o *Nexus 2.0* e disparar cobranças.\n` +
      `• Empresas: *${labels}*\n` +
      `• Filtro: ${cobrancaFilterLabel(payload)}\n\n` +
      `Digite *sim* para continuar (escolher conexão e template) ou *cancelar*.`
    );
  }

  describeCobrancaCompanies(): string {
    const lines = COBRANCA_COMPANY_DEFS.map((c, i) => `${i + 1}. *${c.label}*`);
    const allN = COBRANCA_COMPANY_DEFS.length + 1;
    return (
      `Quais *empresas* deseja cobrar?\n\n` +
      `${lines.join('\n')}\n` +
      `${allN}. *Todas*\n\n` +
      `Digite o número (ex: *1*), vários (ex: *1,2,3*) ou *${allN}* / *todas*.\n` +
      `Ou *cancelar*.`
    );
  }

  describeCobrancaPeriod(): string {
    return (
      `Qual o *período* dos vencimentos?\n\n` +
      `1. *Hoje*\n` +
      `2. *Data específica* (início e fim)\n\n` +
      `Digite *1*, *2* ou *cancelar*.`
    );
  }

  describeCobrancaInstances(instances: CobrancaInstanceOption[]): string {
    if (!instances.length) {
      return 'Não encontrei conexões WhatsApp no *Nexus 2.0*. Conecte uma instância e tente de novo.';
    }
    const lines = instances.map((inst, i) => {
      const status = inst.status === 'connected' ? '🟢' : '⚪';
      return `${i + 1}. ${status} *${inst.name}*`;
    });
    return (
      `Em qual *conexão* deseja executar as cobranças?\n\n` +
      `${lines.join('\n')}\n\n` +
      `Digite o *número* da conexão ou *cancelar*.`
    );
  }

  describeCobrancaTemplates(templates: CobrancaTemplateOption[], instanceName: string): string {
    if (!templates.length) {
      return (
        `Não encontrei templates aprovados na conexão *${instanceName}*.\n` +
        `Cadastre/aprove um template na Meta e tente de novo.`
      );
    }
    const lines = templates.map((t, i) => `${i + 1}. *${t.name}* (${t.language})`);
    return (
      `Conexão: *${instanceName}*\n\n` +
      `Qual *template* deseja usar?\n\n` +
      `${lines.join('\n')}\n\n` +
      `Digite o *número* do template ou *cancelar*.`
    );
  }

  describeCobrancaWhen(payload: PendingCobrancaPayload): string {
    return (
      `Tudo certo para iniciar:\n` +
      `• Empresas: *${payload.companyLabels.join(' e ')}*\n` +
      `• Filtro: ${cobrancaFilterLabel(payload)}\n` +
      `• Conexão: *${payload.instanceName || '—'}*\n` +
      `• Template: *${payload.templateName || '—'}*\n\n` +
      `Quando iniciar?\n\n` +
      `• *agora* — inicia imediatamente\n` +
      `• *14:00* — agenda (horário de Brasília)\n` +
      `• *cancelar* — não dispara`
    );
  }
}

export const infoAssistantActionsService = new InfoAssistantActionsService();
