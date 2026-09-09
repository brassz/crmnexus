import { getSupabaseAdmin } from '../../infrastructure/database/supabase.js';
import { cobrancaExportService } from '../../infrastructure/cobranca/cobranca-export.service.js';
import { formatCurrencyBr } from '../../infrastructure/cobranca/cobranca-messages.js';
import { formatDateBr, todayBrazil } from '../../infrastructure/cobranca/date-brazil.js';
import type { CobrancaExportItem } from '../../shared/types/cobranca.types.js';
import {
  parseTenantInfoAssistantSettings,
  type TenantInfoAssistantSettings,
} from '../../shared/constants/info-assistant.js';
import {
  markDueDigestSent,
  setDueDigestPending,
  wasDueDigestSent,
} from '../../infrastructure/cache/info-assistant-digest.store.js';
import { infoAssistantService } from './info-assistant.service.js';
import { cobrancaDispatchService } from './cobranca-dispatch.service.js';
import { normalizePhone } from './whatsapp.service.js';

const DEFAULT_DIGEST_HOUR = 8;
const MAX_LIST_LINES = 40;

function paymentDateBrazil(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  } catch {
    return iso.slice(0, 10);
  }
}

function hasPaymentToday(item: CobrancaExportItem, today: string): boolean {
  if (!item.last_payment_at) return false;
  return paymentDateBrazil(item.last_payment_at) === today;
}

function digestHourFromSettings(settings: TenantInfoAssistantSettings): number {
  if (typeof settings.digest_hour === 'number' && settings.digest_hour >= 0 && settings.digest_hour <= 23) {
    return settings.digest_hour;
  }
  const envHour = Number(process.env.INFO_ASSISTANT_DIGEST_HOUR || DEFAULT_DIGEST_HOUR);
  return Number.isFinite(envHour) ? envHour : DEFAULT_DIGEST_HOUR;
}

export class InfoAssistantDigestService {
  private db = getSupabaseAdmin();

  async runScheduled(hourBrazil: number) {
    const tenants = await this.listEligibleTenants();
    const results: Array<{ tenantId: string; status: string; total?: number }> = [];

    for (const tenant of tenants) {
      const hour = digestHourFromSettings(tenant.settings);
      if (hour !== hourBrazil) continue;

      try {
        const result = await this.sendDueTodayDigest(tenant.id, tenant.settings);
        results.push({ tenantId: tenant.id, ...result });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[InfoAssistantDigest] tenant=${tenant.id}`, msg);
        results.push({ tenantId: tenant.id, status: 'error' });
      }
    }

    return results;
  }

  private async listEligibleTenants(): Promise<
    Array<{ id: string; settings: TenantInfoAssistantSettings }>
  > {
    const { data, error } = await this.db.from('tenants').select('id, settings');
    if (error) throw new Error(error.message);

    const list: Array<{ id: string; settings: TenantInfoAssistantSettings }> = [];
    for (const row of data || []) {
      const settings = parseTenantInfoAssistantSettings(
        (row.settings as Record<string, unknown> | null)?.info_assistant,
        true
      );
      if (!settings.enabled) continue;
      if (!settings.instance_id) continue;
      if (!settings.allowed_phones.length) continue;
      list.push({ id: row.id as string, settings });
    }
    return list;
  }

  async collectUnpaidDueToday(): Promise<{
    today: string;
    items: Array<CobrancaExportItem & { company_label: string; company: string }>;
  }> {
    const today = todayBrazil();
    const summary = await cobrancaExportService.fetchAll({ due_today: true });
    const items: Array<CobrancaExportItem & { company_label: string; company: string }> = [];

    for (const company of summary.companies) {
      if (company.error) continue;
      for (const item of company.items) {
        if (item.source !== 'loan') continue;
        if (hasPaymentToday(item, today)) continue;
        // Já quitado / sem saldo
        if ((item.amounts?.total || 0) <= 0) continue;
        items.push({
          ...item,
          company: company.company,
          company_label: company.company_label,
        });
      }
    }

    items.sort((a, b) => {
      const c = a.company_label.localeCompare(b.company_label, 'pt-BR');
      if (c !== 0) return c;
      return a.client_name.localeCompare(b.client_name, 'pt-BR');
    });

    return { today, items };
  }

  formatDigestMessage(
    today: string,
    items: Array<CobrancaExportItem & { company_label: string }>
  ): string {
    const dateLabel = formatDateBr(today);
    if (!items.length) {
      return (
        `📋 *Vencimentos de ${dateLabel}*\n\n` +
        `Nenhum empréstimo vencendo hoje sem pagamento registrado (todas as empresas).\n\n` +
        `_Mensagem automática do assistente Nexus._`
      );
    }

    const byCompany = new Map<string, typeof items>();
    for (const item of items) {
      const list = byCompany.get(item.company_label) || [];
      list.push(item);
      byCompany.set(item.company_label, list);
    }

    const chunks: string[] = [
      `📋 *Vencimentos de ${dateLabel}*`,
      `Empréstimos que vencem hoje *sem pagamento registrado*: *${items.length}*`,
      '',
    ];

    let lineCount = 0;
    for (const [company, companyItems] of byCompany) {
      chunks.push(`*${company}* (${companyItems.length})`);
      for (const item of companyItems) {
        if (lineCount >= MAX_LIST_LINES) {
          chunks.push(`… e mais ${items.length - lineCount} cliente(s).`);
          break;
        }
        const total = formatCurrencyBr(item.amounts.total || 0);
        const phone = item.client_phone ? ` · ${item.client_phone}` : '';
        chunks.push(`• ${item.client_name}${phone} — ${total}`);
        lineCount += 1;
      }
      chunks.push('');
      if (lineCount >= MAX_LIST_LINES) break;
    }

    chunks.push(
      `Deseja *iniciar as cobranças* desses clientes agora?`,
      ``,
      `Digite *1* para *SIM*`,
      `Digite *2* para *NÃO*`
    );

    return chunks.join('\n').trim();
  }

  async sendDueTodayDigest(
    tenantId: string,
    settings?: TenantInfoAssistantSettings
  ): Promise<{ status: string; total?: number }> {
    const cfg = settings || (await infoAssistantService.getTenantSettings(tenantId));
    if (!cfg.enabled || !cfg.instance_id || !cfg.allowed_phones.length) {
      return { status: 'skipped_config' };
    }

    const today = todayBrazil();
    if (await wasDueDigestSent(tenantId, today)) {
      return { status: 'already_sent' };
    }

    const { items } = await this.collectUnpaidDueToday();
    const text = this.formatDigestMessage(today, items);

    let sent = 0;
    for (const phone of cfg.allowed_phones) {
      const digits = normalizePhone(phone);
      if (!digits) continue;
      await infoAssistantService.sendTextToPhone({
        tenantId,
        instanceId: cfg.instance_id,
        phone: digits,
        text,
      });
      if (items.length) {
        await setDueDigestPending(tenantId, digits, {
          tenantId,
          runDate: today,
          totalItems: items.length,
          createdAt: new Date().toISOString(),
        });
      }
      sent += 1;
    }

    await markDueDigestSent(tenantId, today);
    console.log(
      `[InfoAssistantDigest] tenant=${tenantId} phones=${sent} items=${items.length} date=${today}`
    );
    return { status: 'sent', total: items.length };
  }

  async confirmStartCobranca(tenantId: string): Promise<{ started: boolean; message: string }> {
    const automations = await cobrancaDispatchService.findActiveCobrancaAutomations();
    const automation = automations.find((a) => a.tenant_id === tenantId);
    if (!automation) {
      return {
        started: false,
        message:
          'Não encontrei a automação de cobrança ativa neste workspace. Ative a cobrança 24h em Automações.',
      };
    }

    await cobrancaDispatchService.startAutomation(tenantId, automation.id, {
      filter: { due_today: true },
      skipDuplicates: true,
      unpaidTodayOnly: true,
    });

    return {
      started: true,
      message:
        '✅ Cobranças *iniciadas* para os vencimentos de hoje (todas as empresas).\nAcompanhe o progresso no painel do CRM.',
    };
  }
}

export const infoAssistantDigestService = new InfoAssistantDigestService();
